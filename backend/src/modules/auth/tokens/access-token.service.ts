import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { authConfig } from '../../../config/index.js';
import { COLLAB_TICKET_TTL_SECONDS } from '../../../constants/index.js';
import type { AuthUser } from '../../../common/types/auth-user.js';

interface AccessTokenPayload {
  sub: string;
  email: string;
  typ: 'access';
  exp?: number;
}

interface CollabTicketPayload {
  sub: string;
  email: string;
  typ: 'collab';
  doc: string;
  sexp: number;
  jti: string;
  exp?: number;
}

export interface IssuedCollabTicket {
  ticket: string;
  expiresIn: number;
}

export interface VerifiedAccessToken {
  user: AuthUser;
  expiresAt: Date | null;
}

export interface VerifiedCollabTicket extends VerifiedAccessToken {
  ticketId: string;
  ticketExpiresAt: Date;
}

@Injectable()
export class AccessTokenService {
  constructor(
    private readonly jwt: JwtService,
    @Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>,
  ) {}

  get ttlSeconds(): number {
    return this.config.accessTtlSeconds;
  }

  sign(user: AuthUser): Promise<string> {
    const payload: AccessTokenPayload = { sub: user.id, email: user.email, typ: 'access' };
    return this.jwt.signAsync(payload, {
      secret: this.config.accessSecret,
      expiresIn: this.config.accessTtlSeconds,
      algorithm: 'HS256',
    });
  }

  async verify(token: string): Promise<AuthUser | null> {
    return (await this.verifyWithExpiry(token))?.user ?? null;
  }

  async signCollabTicket(user: AuthUser, documentId: string, sessionExpiresAt: Date): Promise<IssuedCollabTicket> {
    const sessionSeconds = Math.floor(sessionExpiresAt.getTime() / 1000);
    const expiresIn = Math.max(1, Math.min(COLLAB_TICKET_TTL_SECONDS, sessionSeconds - Math.floor(Date.now() / 1000)));
    const payload: CollabTicketPayload = {
      sub: user.id,
      email: user.email,
      typ: 'collab',
      doc: documentId,
      sexp: sessionSeconds,
      jti: randomUUID(),
    };
    const ticket = await this.jwt.signAsync(payload, { secret: this.config.accessSecret, expiresIn, algorithm: 'HS256' });
    return { ticket, expiresIn };
  }

  async verifyCollabTicket(ticket: string, documentId: string): Promise<VerifiedCollabTicket | null> {
    try {
      const payload = await this.jwt.verifyAsync<CollabTicketPayload>(ticket, {
        secret: this.config.accessSecret,
        algorithms: ['HS256'],
      });
      if (payload.typ !== 'collab' || payload.doc !== documentId) return null;
      if (typeof payload.sub !== 'string' || typeof payload.sexp !== 'number') return null;
      if (typeof payload.jti !== 'string' || typeof payload.exp !== 'number') return null;
      if (payload.sexp * 1000 <= Date.now()) return null;
      return {
        user: { id: payload.sub, email: payload.email },
        expiresAt: new Date(payload.sexp * 1000),
        ticketId: payload.jti,
        ticketExpiresAt: new Date(payload.exp * 1000),
      };
    } catch {
      return null;
    }
  }

  async verifyWithExpiry(token: string): Promise<VerifiedAccessToken | null> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.accessSecret,
        algorithms: ['HS256'],
      });
      if (payload.typ !== 'access' || typeof payload.sub !== 'string') return null;
      return {
        user: { id: payload.sub, email: payload.email },
        expiresAt: typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : null,
      };
    } catch {
      return null;
    }
  }
}
