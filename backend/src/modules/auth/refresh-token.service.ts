import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { authConfig } from '../../config/index.js';
import { REFRESH_REUSE_GRACE_MS } from '../../constants/index.js';
import { AppException, ErrorCode } from '../../common/exceptions/index.js';
import { generateOpaqueToken, sha256Hex } from '../../common/utils/crypto.util.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { RefreshToken } from '../../generated/prisma/client.js';

export interface IssuedRefreshToken {
  token: string;
  expiresAt: Date;
}

export interface RefreshContext {
  userAgent?: string;
  ip?: string;
}

type StoredRefreshToken = Pick<RefreshToken, 'userId' | 'familyId' | 'expiresAt' | 'revokedAt' | 'replacedBy'>;

class LostRotationRace extends Error {}

const invalidRefreshToken = () =>
  new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.InvalidRefreshToken, 'Refresh token is invalid or expired');

@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  async issue(userId: string, context: RefreshContext, familyId: string = randomUUID()): Promise<IssuedRefreshToken> {
    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + this.config.refreshTtlSeconds * 1000);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: sha256Hex(token),
        expiresAt,
        userAgent: context.userAgent?.slice(0, 512),
        ip: context.ip?.slice(0, 45),
      },
    });
    return { token, expiresAt };
  }

  async rotate(token: string, context: RefreshContext): Promise<{ userId: string } & IssuedRefreshToken> {
    const tokenHash = sha256Hex(token);
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!existing) throw invalidRefreshToken();
    if (existing.revokedAt) return this.rotateRevoked(existing, context);
    if (existing.expiresAt.getTime() <= Date.now()) throw invalidRefreshToken();

    const next = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + this.config.refreshTtlSeconds * 1000);

    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.refreshToken.create({
          data: {
            userId: existing.userId,
            familyId: existing.familyId,
            tokenHash: sha256Hex(next),
            expiresAt,
            userAgent: context.userAgent?.slice(0, 512),
            ip: context.ip?.slice(0, 45),
          },
        });
        const { count } = await tx.refreshToken.updateMany({
          where: { id: existing.id, revokedAt: null },
          data: { revokedAt: new Date(), replacedBy: created.id },
        });
        if (count === 0) throw new LostRotationRace();
      });
    } catch (error) {
      if (!(error instanceof LostRotationRace)) throw error;
      const current = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
      if (!current?.revokedAt) throw invalidRefreshToken();
      return this.rotateRevoked(current, context);
    }

    return { userId: existing.userId, token: next, expiresAt };
  }

  async revoke(token: string): Promise<void> {
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256Hex(token) } });
    if (existing) await this.revokeFamily(existing.familyId);
  }

  private async rotateRevoked(token: StoredRefreshToken, context: RefreshContext): Promise<{ userId: string } & IssuedRefreshToken> {
    if (await this.isConcurrentRotation(token)) {
      this.logger.log({ event: 'auth.refresh_token_concurrent_rotation', userId: token.userId, familyId: token.familyId });
      const issued = await this.issue(token.userId, context, token.familyId);
      return { userId: token.userId, ...issued };
    }
    await this.revokeFamily(token.familyId);
    this.logger.warn({ event: 'auth.refresh_token_reuse', userId: token.userId, familyId: token.familyId });
    throw invalidRefreshToken();
  }

  private async isConcurrentRotation(token: StoredRefreshToken): Promise<boolean> {
    if (token.revokedAt === null || token.replacedBy === null) return false;
    if (Date.now() - token.revokedAt.getTime() >= REFRESH_REUSE_GRACE_MS) return false;
    if (token.expiresAt.getTime() <= Date.now()) return false;
    const replacement = await this.prisma.refreshToken.findUnique({
      where: { id: token.replacedBy },
      select: { revokedAt: true },
    });
    return replacement !== null && replacement.revokedAt === null;
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
