import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';

/** JWS algorithm used for access tokens and collab tickets (Ed25519 signatures). */
export const JWT_ALGORITHM = 'EdDSA';

/**
 * Keys are configured as single-line base64 DER (PKCS#8 for the private key, SPKI for the public key) so they fit
 * in `.env` files and docker-compose without multi-line quoting. A full PEM block is accepted as well: its
 * header, footer and line breaks are stripped before decoding.
 */
function derBytes(value: string): Buffer {
  const body = value
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END) [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  return Buffer.from(body, 'base64');
}

function assertEd25519(key: KeyObject, name: string): KeyObject {
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${name} must be an Ed25519 key, got ${key.asymmetricKeyType ?? 'unknown'}`);
  }
  return key;
}

export function loadPrivateKey(value: string): KeyObject {
  return assertEd25519(createPrivateKey({ key: derBytes(value), format: 'der', type: 'pkcs8' }), 'JWT_PRIVATE_KEY');
}

export function loadPublicKey(value: string): KeyObject {
  return assertEd25519(createPublicKey({ key: derBytes(value), format: 'der', type: 'spki' }), 'JWT_PUBLIC_KEY');
}

/** Stable comparable form of a public key, used to check that the configured key pair belongs together. */
export function publicKeyFingerprint(key: KeyObject): string {
  const publicKey = key.type === 'public' ? key : createPublicKey(key);
  return publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
}

export function keyPairMatches(privateKey: KeyObject, publicKey: KeyObject): boolean {
  return publicKeyFingerprint(privateKey) === publicKeyFingerprint(publicKey);
}
