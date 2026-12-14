import { HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import argon2 from 'argon2';
import { AppException, ErrorCode, NotFoundAppException } from '../../common/exceptions/index.js';
import { normalizeEmail } from '../../common/utils/normalize.util.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AuthTokensDto } from './dto/auth-tokens.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { publicUserSelect, toUserDto, UserDto } from './dto/user.dto.js';
import { LoginAttemptsService } from './login-attempts.service.js';
import { RefreshContext, RefreshTokenService } from './refresh-token.service.js';
import { AccessTokenService, type IssuedCollabTicket } from './tokens/access-token.service.js';

const DUMMY_HASH_INPUT = 'collab-docs-timing-equaliser';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly dummyHash = argon2.hash(DUMMY_HASH_INPUT);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly loginAttempts: LoginAttemptsService,
  ) {}

  async register(dto: RegisterDto, context: RefreshContext): Promise<AuthTokensDto> {
    const email = normalizeEmail(dto.email);
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    try {
      const user = await this.prisma.user.create({ data: { email, name: dto.name, passwordHash }, select: publicUserSelect });
      this.logger.log({ event: 'auth.registered', userId: user.id });
      return this.issueTokens(user, context);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(HttpStatus.CONFLICT, ErrorCode.EmailTaken, 'An account with this email already exists');
      }
      throw error;
    }
  }

  async login(dto: LoginDto, context: RefreshContext): Promise<AuthTokensDto> {
    const email = normalizeEmail(dto.email);
    await this.loginAttempts.assertAllowed(email);
    const user = await this.prisma.user.findUnique({ where: { email }, select: { ...publicUserSelect, passwordHash: true } });
    const valid = user
      ? await argon2.verify(user.passwordHash, dto.password)
      : await argon2.verify(await this.dummyHash, dto.password).then(() => false);

    if (!user || !valid) {
      await this.loginAttempts.recordFailure(email);
      this.logger.warn({ event: 'auth.login_failed' });
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.InvalidCredentials, 'Invalid email or password');
    }
    await this.loginAttempts.recordSuccess(email);
    return this.issueTokens(user, context);
  }

  async refresh(refreshToken: string, context: RefreshContext): Promise<AuthTokensDto> {
    const rotated = await this.refreshTokens.rotate(refreshToken, context);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: rotated.userId }, select: publicUserSelect });
    return {
      accessToken: await this.accessTokens.sign(user),
      accessTokenExpiresIn: this.accessTokens.ttlSeconds,
      refreshToken: rotated.token,
      refreshTokenExpiresAt: rotated.expiresAt.toISOString(),
      user: toUserDto(user),
    };
  }

  async collabTicket(authorization: string | undefined, documentId: string): Promise<IssuedCollabTicket> {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    const verified = await this.accessTokens.verifyWithExpiry(token);
    if (!verified?.expiresAt) throw new UnauthorizedException('Missing or invalid access token');
    return this.accessTokens.signCollabTicket(verified.user, documentId, verified.expiresAt);
  }

  logout(refreshToken: string): Promise<void> {
    return this.refreshTokens.revoke(refreshToken);
  }

  async me(userId: string): Promise<UserDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: publicUserSelect });
    if (!user) throw new NotFoundAppException('User');
    return toUserDto(user);
  }

  private async issueTokens(
    user: { id: string; email: string; name: string; avatarUrl: string | null },
    context: RefreshContext,
  ): Promise<AuthTokensDto> {
    const refresh = await this.refreshTokens.issue(user.id, context);
    return {
      accessToken: await this.accessTokens.sign(user),
      accessTokenExpiresIn: this.accessTokens.ttlSeconds,
      refreshToken: refresh.token,
      refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
      user: toUserDto(user),
    };
  }
}
