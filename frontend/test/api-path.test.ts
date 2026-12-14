import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: vi.fn<() => Headers>(() => new Headers()), cookies: vi.fn<() => void>() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn<(url: string) => never>() }));

const { apiPath, isSafeApiPath, api } = await import('@/lib/api/server');

describe('paths that server actions and loaders send to the API', () => {
  const ID = '01938a2b-0000-7000-8000-000000000001';

  it('keeps ordinary ids and provider ids', () => {
    expect(apiPath`/workspaces/${ID}/members/${ID}`).toBe(`/workspaces/${ID}/members/${ID}`);
    expect(apiPath`/billing/checkout-sessions/${'cs_0a1b2c'}/pay`).toBe('/billing/checkout-sessions/cs_0a1b2c/pay');
  });

  it.each(['..', '../../auth/me', 'a/b', '%2e%2e', '..%2Fauth', 'x?y=1', '', 'a\\b'])(
    'rejects %j as a path value before any request is made',
    (value) => {
      expect(() => apiPath`/notifications/${value}/read`).toThrow(expect.objectContaining({ status: 404 }));
    },
  );

  it('the client refuses dot segments and encoded separators even without apiPath', async () => {
    expect(isSafeApiPath('/workspaces/1/members')).toBe(true);
    expect(isSafeApiPath('/workspaces?q=..')).toBe(true);
    expect(isSafeApiPath('/workspaces/../auth/me')).toBe(false);
    expect(isSafeApiPath('/workspaces/./x')).toBe(false);
    expect(isSafeApiPath('/workspaces/%2e%2e/auth')).toBe(false);
    expect(isSafeApiPath('/workspaces/a%2Fb')).toBe(false);
    await expect(api.get('/notifications/../auth/me')).rejects.toMatchObject({ status: 404 });
  });
});
