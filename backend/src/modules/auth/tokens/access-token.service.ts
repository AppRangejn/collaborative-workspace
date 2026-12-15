import { Inject, Injectable } from '@nestjs/common';
import { randomUUID, type KeyObject } from 'node:crypto';
import type { ConfigType } from '@nestjs/config';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { authConfig } from '../../../config/index.js';
import { COLLAB_TICKET_TTL_SECONDS } from '../../../constants/index.js';
import { JWT_ALGORITHM, loadPrivateKey, loadPublicKey } from '../../../common/utils/jwt-keys.util.js';
import type { AuthUser } from '../../../common/types/auth-user.js';

interface AccessTokenPayload extends JWTPayload {
  sub: string;
  email: string;
  typ: 'access';
}

interface CollabTicketPayload extends JWTPayload {
  sub: string;
  email: string;
  typ: 'collab';
  doc: string;
  sexp: number;
  jti: string;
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

/**
 * Issues and verifies access tokens and collab tickets with an Ed25519 key pair (JWS `EdDSA`).
 * Signing needs the private key, which only the API process receives; verification needs only the public key,
 * so the collab gateway and the Next.js middleware cannot mint tokens.
 */
@Injectable()
export class AccessTokenService {
  private readonly privateKey: KeyObject | null;
  private readonly publicKey: KeyObject;

  constructor(@Inject(authConfig.KEY) private readonly config: ConfigType<typeof authConfig>) {
    this.privateKey = config.privateKey ? loadPrivateKey(config.privateKey) : null;
    this.publicKey = loadPublicKey(config.publicKey);
  }

  get ttlSeconds(): number {
    return this.config.accessTtlSeconds;
  }

  get canSign(): boolean {
    return this.privateKey !== null;
  }

  private signingKey(): KeyObject {
    if (!this.privateKey) throw new Error('JWT_PRIVATE_KEY is not configured: this process cannot issue tokens');
    return this.privateKey;
  }

  sign(user: AuthUser): Promise<string> {
    return new SignJWT({ email: user.email, typ: 'access' })
      .setProtectedHeader({ alg: JWT_ALGORITHM })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + this.config.accessTtlSeconds)
      .sign(this.signingKey());
  }

  async verify(token: string): Promise<AuthUser | null> {
    return (await this.verifyWithExpiry(token))?.user ?? null;
  }

  async signCollabTicket(user: AuthUser, documentId: string, sessionExpiresAt: Date): Promise<IssuedCollabTicket> {
    const sessionSeconds = Math.floor(sessionExpiresAt.getTime() / 1000);
    const nowSeconds = Math.floor(Date.now() / 1000);
    // A ticket never outlives the access token it was exchanged for.
    const expiresIn = Math.max(1, Math.min(COLLAB_TICKET_TTL_SECONDS, sessionSeconds - nowSeconds));
    const ticket = await new SignJWT({ email: user.email, typ: 'collab', doc: documentId, sexp: sessionSeconds })
      .setProtectedHeader({ alg: JWT_ALGORITHM })
      .setSubject(user.id)
      .setJti(randomUUID())
      .setIssuedAt(nowSeconds)
      .setExpirationTime(nowSeconds + expiresIn)
      .sign(this.signingKey());
    return { ticket, expiresIn };
  }

  async verifyCollabTicket(ticket: string, documentId: string): Promise<VerifiedCollabTicket | null> {
    const payload = await this.verifyPayload<CollabTicketPayload>(ticket);
    if (!payload || payload.typ !== 'collab' || payload.doc !== documentId) return null;
    if (typeof payload.sub !== 'string' || typeof payload.sexp !== 'number') return null;
    if (typeof payload.jti !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.sexp * 1000 <= Date.now()) return null;
    return {
      user: { id: payload.sub, email: payload.email },
      expiresAt: new Date(payload.sexp * 1000),
      ticketId: payload.jti,
      ticketExpiresAt: new Date(payload.exp * 1000),
    };
  }

  async verifyWithExpiry(token: string): Promise<VerifiedAccessToken | null> {
    const payload = await this.verifyPayload<AccessTokenPayload>(token);
    if (!payload || payload.typ !== 'access' || typeof payload.sub !== 'string') return null;
    return {
      user: { id: payload.sub, email: payload.email },
      expiresAt: typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : null,
    };
  }

  private async verifyPayload<T extends JWTPayload>(token: string): Promise<T | null> {
    try {
      // Pinning the algorithm rejects `alg: none` and any symmetric algorithm confusion. `exp` is required: jose only
      // checks it when present, and a token without one must never be accepted as valid forever.
      const { payload } = await jwtVerify<T>(token, this.publicKey, { algorithms: [JWT_ALGORITHM], requiredClaims: ['exp', 'sub'] });
      return payload;
    } catch {
      return null;
    }
  }
}
