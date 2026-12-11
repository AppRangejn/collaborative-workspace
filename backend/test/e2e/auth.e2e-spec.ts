import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';

interface TokensBody {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string };
}

describe('authentication: JWT access + rotating refresh tokens', () => {
  let stack: TestStack;
  const email = `Auth-${randomUUID()}@E2E.test`;
  const password = 'correct-horse-battery';
  let tokens: TokensBody;
  let rotatedAway = '';
  let siblings: string[] = [];

  beforeAll(async () => {
    stack = await startTestStack();
  });

  afterAll(async () => {
    await stack.close();
  });

  it('registers with a normalised email and rejects a duplicate', async () => {
    const response = await stack.http.post<TokensBody>('/auth/register', { email, password, name: 'Auth' });
    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(email.toLowerCase());
    tokens = response.body;

    const duplicate = await stack.http.post<ApiError>('/auth/register', { email: email.toLowerCase(), password, name: 'Again' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('EMAIL_TAKEN');
  });

  it('protects private routes and accepts the access token', async () => {
    expect((await stack.http.get<ApiError>('/auth/me')).status).toBe(401);
    expect((await stack.http.withToken('not-a-jwt').get<ApiError>('/auth/me')).status).toBe(401);
    const me = await stack.http.withToken(tokens.accessToken).get<{ id: string }>('/auth/me');
    expect(me.body.id).toBe(tokens.user.id);
  });

  it('rejects wrong credentials with a generic error', async () => {
    const response = await stack.http.post<ApiError>('/auth/login', { email, password: 'wrong-password-123' });
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('parallel refreshes with the same token (several browser requests at once) all succeed', async () => {
    const results = await Promise.all(
      [0, 1, 2].map(() => stack.http.post<TokensBody>('/auth/refresh', { refreshToken: tokens.refreshToken })),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(results.map((r) => r.body.refreshToken)).size).toBe(3);
    rotatedAway = tokens.refreshToken;
    tokens = results[0]!.body;
    siblings = results.slice(1).map((r) => r.body.refreshToken);
  });

  it('logout revokes the whole token family, and reuse is rejected', async () => {
    const logout = await stack.http.withToken(tokens.accessToken).post('/auth/logout', { refreshToken: tokens.refreshToken });
    expect(logout.status).toBe(204);
    const reuse = await stack.http.post<ApiError>('/auth/refresh', { refreshToken: tokens.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.code).toBe('INVALID_REFRESH_TOKEN');
    const withinGrace = await stack.http.post<ApiError>('/auth/refresh', { refreshToken: rotatedAway });
    expect(withinGrace.status).toBe(401);
    for (const sibling of siblings) {
      expect((await stack.http.post<ApiError>('/auth/refresh', { refreshToken: sibling })).status).toBe(401);
    }
  });
});
