// Prints a fresh Ed25519 key pair in the single-line format expected by JWT_PRIVATE_KEY / JWT_PUBLIC_KEY.
// Only the API gets JWT_PRIVATE_KEY; the collab gateway, the worker and the frontend get JWT_PUBLIC_KEY.
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
console.log(`JWT_PRIVATE_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`);
console.log(`JWT_PUBLIC_KEY=${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')}`);
