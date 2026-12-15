import { jwtVerify } from 'jose';

export interface AccessTokenClaims {
  sub: string;
  email: string;
  exp: number;
}

/** Must match the backend: Ed25519 signatures. The frontend only ever holds the public key. */
const ALGORITHM = 'EdDSA';

const keys = new Map<string, Promise<CryptoKey>>();

/** Accepts the key as single-line base64 SPKI DER (as in `.env`) or as a PEM block. */
function spkiBytes(value: string): Uint8Array<ArrayBuffer> {
  const body = value
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Web Crypto is available in the Edge runtime; importing once per key value avoids re-parsing on every request.
function publicKey(value: string): Promise<CryptoKey> {
  let key = keys.get(value);
  if (!key) {
    key = crypto.subtle.importKey('spki', spkiBytes(value), { name: 'Ed25519' }, false, ['verify']);
    key.catch(() => keys.delete(value));
    keys.set(value, key);
  }
  return key;
}

export async function verifyAccessToken(
  token: string | undefined,
  publicKeyValue: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<AccessTokenClaims | null> {
  if (!token) return null;
  // A broken key is a configuration error: let it throw instead of silently treating every user as signed out.
  const key = await publicKey(publicKeyValue);
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [ALGORITHM],
      currentDate: new Date(nowSeconds * 1000),
    });
    if (payload.typ !== 'access') return null;
    if (typeof payload.sub !== 'string' || typeof payload.email !== 'string' || typeof payload.exp !== 'number') return null;
    return { sub: payload.sub, email: payload.email, exp: payload.exp };
  } catch {
    return null;
  }
}
