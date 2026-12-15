import { generateKeyPairSync } from 'node:crypto';
import { SignJWT, type JWTPayload } from 'jose';
import { loadPrivateKey } from '../../src/common/utils/jwt-keys.util.js';
import { AccessTokenService } from '../../src/modules/auth/tokens/access-token.service.js';

export interface TestKeyPair {
  privateKey: string;
  publicKey: string;
}

export function generateTestKeyPair(): TestKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
}

export function tokenService(keys: Partial<TestKeyPair>, accessTtlSeconds = 900): AccessTokenService {
  return new AccessTokenService({
    privateKey: keys.privateKey ?? null,
    publicKey: keys.publicKey,
    accessTtlSeconds,
  } as never);
}

/** Signs arbitrary claims with the given private key, for tests that need malformed or short-lived tokens. */
export function signRaw(privateKey: string, claims: JWTPayload, expiresInSeconds: number): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuedAt(now)
    .setExpirationTime(now + expiresInSeconds)
    .sign(loadPrivateKey(privateKey));
}

/** Key pair from the environment (.env.test), used by e2e tests talking to the real API and gateway. */
export function environmentKeys(): TestKeyPair {
  const privateKey = process.env.JWT_PRIVATE_KEY;
  const publicKey = process.env.JWT_PUBLIC_KEY;
  if (!privateKey || !publicKey) throw new Error('JWT_PRIVATE_KEY and JWT_PUBLIC_KEY must be set for e2e tests');
  return { privateKey, publicKey };
}
