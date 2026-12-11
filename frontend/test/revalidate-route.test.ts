import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { revalidateTag } = vi.hoisted(() => ({
  revalidateTag: vi.fn<(tag: string, profile: string | { expire?: number }) => void>(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  revalidateTag,
  cacheTag: vi.fn<(tag: string) => void>(),
  cacheLife: vi.fn<(profile: string) => void>(),
}));

const { POST } = await import('@/app/api/revalidate/route');
const { NextRequest } = await import('next/server');

const request = (body: unknown, secret?: string) =>
  new NextRequest('http://localhost:3000/api/revalidate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(secret && { 'x-revalidate-secret': secret }) },
    body: JSON.stringify(body),
  });

describe('POST /api/revalidate (on-demand ISR)', () => {
  beforeEach(() => {
    vi.stubEnv('FRONTEND_REVALIDATE_SECRET', 'expected-secret-value');
    revalidateTag.mockClear();
  });

  afterEach(() => vi.unstubAllEnvs());

  it('expires the cached public page immediately for a valid request', async () => {
    const response = await POST(request({ slug: 'release-notes-a1b2c3' }, 'expected-secret-value'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revalidated: true, slug: 'release-notes-a1b2c3' });
    expect(revalidateTag).toHaveBeenCalledWith('public-page:release-notes-a1b2c3', { expire: 0 });
  });

  it.each([
    ['missing secret', undefined],
    ['wrong secret', 'wrong-secret-value'],
  ])('rejects a request with a %s', async (_, secret) => {
    const response = await POST(request({ slug: 'release-notes-a1b2c3' }, secret));
    expect(response.status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it.each([['../etc/passwd'], ['UPPER'], [''], [42]])('rejects an invalid slug %j', async (slug) => {
    const response = await POST(request({ slug }, 'expected-secret-value'));
    expect(response.status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
