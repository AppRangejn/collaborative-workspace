import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publicPageExists, resetPublicPageExistsCache } from '@/lib/content/public-page-exists';
import { middleware } from '@/middleware';

const fetchMock = vi.fn<typeof fetch>();
const options = { apiUrl: 'http://api.internal:4000', internalSecret: 'internal-secret' };

beforeEach(() => {
  resetPublicPageExistsCache();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('public page existence check', () => {
  it('asks the API with the internal secret and a HEAD request', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(publicPageExists('release-notes-a1b2c3', options)).resolves.toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://api.internal:4000/api/v1/public/pages/release-notes-a1b2c3');
    expect(init?.method).toBe('HEAD');
    expect(new Headers(init?.headers).get('x-internal-secret')).toBe('internal-secret');
  });

  it('caches a found page briefly but never caches a missing one', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await publicPageExists('found-a1b2c3', { ...options, now: 1_000 });
    await publicPageExists('found-a1b2c3', { ...options, now: 2_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await publicPageExists('found-a1b2c3', { ...options, now: 10_000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(publicPageExists('missing-a1b2c3', options)).resolves.toBe(false);
    await expect(publicPageExists('missing-a1b2c3', options)).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('returns null when the API cannot answer, so the page renders as before', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(publicPageExists('page-a1b2c3', options)).resolves.toBeNull();
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
    await expect(publicPageExists('page-a1b2c3', options)).resolves.toBeNull();
  });
});

describe('middleware on /p/<slug>', () => {
  beforeEach(() => {
    vi.stubEnv('JWT_PUBLIC_KEY', 'MCowBQYDK2VwAyEAbSE5mAoYqRIBqkkytVisWMHQ6UDbdm21jP10mxcVMrs=');
    vi.stubEnv('API_INTERNAL_URL', 'http://api.internal:4000');
    vi.stubEnv('INTERNAL_API_SECRET', 'internal-secret');
  });

  it('answers an unknown slug with a real 404 before the page renders', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    const response = await middleware(new NextRequest('http://localhost:3000/p/unknown-a1b2c3'));
    expect(response.status).toBe(404);
    expect(response.headers.get('x-middleware-rewrite')).toContain('/_not-found');
  });

  it('lets a published page through', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    const response = await middleware(new NextRequest('http://localhost:3000/p/known-a1b2c3'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('treats the rewritten /_not-found request as public instead of redirecting to /login', async () => {
    const response = await middleware(new NextRequest('http://localhost:3000/_not-found'));
    expect(response.headers.get('location')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
