// @vitest-environment node
import { createHmac, generateKeyPairSync, sign as edSign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@/lib/auth/jwt';

const keys = generateKeyPairSync('ed25519');
const PUBLIC_KEY = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const PUBLIC_PEM = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const foreign = generateKeyPairSync('ed25519');
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sign(payload: object, privateKey = keys.privateKey, header: object = { alg: 'EdDSA', typ: 'JWT' }): string {
  const head = `${b64(header)}.${b64(payload)}`;
  return `${head}.${edSign(null, Buffer.from(head), privateKey).toString('base64url')}`;
}

const NOW = 1_800_000_000;
const valid = { sub: 'user-1', email: 'a@b.c', typ: 'access', exp: NOW + 600 };

describe('verifyAccessToken (edge-compatible EdDSA, public key only)', () => {
  it('accepts a token signed by the backend private key', async () => {
    await expect(verifyAccessToken(sign(valid), PUBLIC_KEY, NOW)).resolves.toEqual({ sub: 'user-1', email: 'a@b.c', exp: NOW + 600 });
  });

  it('accepts the public key as a PEM block too', async () => {
    await expect(verifyAccessToken(sign(valid), PUBLIC_PEM, NOW)).resolves.not.toBeNull();
  });

  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(valid)}`;
  const hmacWithPublicKey = `${head}.${createHmac('sha256', PUBLIC_KEY).update(head).digest('base64url')}`;

  it.each([
    ['missing token', undefined],
    ['garbage', 'not.a.jwt'],
    ['another key pair', sign(valid, foreign.privateKey)],
    ['HS256 keyed with the public key', hmacWithPublicKey],
    ['expired', sign({ ...valid, exp: NOW - 1 })],
    ['refresh-type token', sign({ ...valid, typ: 'refresh' })],
    ['collab ticket', sign({ ...valid, typ: 'collab' })],
    ['alg none', `${b64({ alg: 'none' })}.${b64(valid)}.`],
    ['missing subject', sign({ email: 'a@b.c', typ: 'access', exp: NOW + 600 })],
  ])('rejects %s', async (_, token) => {
    await expect(verifyAccessToken(token, PUBLIC_KEY, NOW)).resolves.toBeNull();
  });

  it('rejects a token whose payload was tampered with', async () => {
    const [header, , signature] = sign(valid).split('.');
    const forged = `${header}.${b64({ ...valid, sub: 'admin' })}.${signature}`;
    await expect(verifyAccessToken(forged, PUBLIC_KEY, NOW)).resolves.toBeNull();
  });

  it('throws on a broken key instead of silently signing everyone out', async () => {
    await expect(verifyAccessToken(sign(valid), 'bm90LWEta2V5', NOW)).rejects.toThrow(/keyData/);
  });
});
