import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@/lib/auth/jwt';

const SECRET = 'test-access-secret-0123456789abcdef0123';
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sign(payload: object, secret = SECRET, header: object = { alg: 'HS256', typ: 'JWT' }): string {
  const head = `${b64(header)}.${b64(payload)}`;
  return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`;
}

const NOW = 1_800_000_000;
const valid = { sub: 'user-1', email: 'a@b.c', typ: 'access', exp: NOW + 600 };

describe('verifyAccessToken (edge-compatible HS256)', () => {
  it('accepts a token signed by the backend secret', async () => {
    await expect(verifyAccessToken(sign(valid), SECRET, NOW)).resolves.toEqual({ sub: 'user-1', email: 'a@b.c', exp: NOW + 600 });
  });

  it.each([
    ['missing token', undefined],
    ['garbage', 'not.a.jwt'],
    ['wrong secret', sign(valid, 'another-secret-another-secret-123')],
    ['expired', sign({ ...valid, exp: NOW - 1 })],
    ['refresh-type token', sign({ ...valid, typ: 'refresh' })],
    ['alg none', sign(valid, SECRET, { alg: 'none' })],
    ['missing subject', sign({ email: 'a@b.c', typ: 'access', exp: NOW + 600 })],
  ])('rejects %s', async (_, token) => {
    await expect(verifyAccessToken(token, SECRET, NOW)).resolves.toBeNull();
  });

  it('rejects a token whose payload was tampered with', async () => {
    const [header, , signature] = sign(valid).split('.');
    const forged = `${header}.${b64({ ...valid, sub: 'admin' })}.${signature}`;
    await expect(verifyAccessToken(forged, SECRET, NOW)).resolves.toBeNull();
  });
});
