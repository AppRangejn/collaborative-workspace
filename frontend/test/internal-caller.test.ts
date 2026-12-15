import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  cacheTag: vi.fn<(tag: string) => void>(),
  cacheLife: vi.fn<(profile: string) => void>(),
}));

const { getPublicPage } = await import('@/lib/content/public-pages');
const { GET } = await import('@/app/api/public/pages/[slug]/attachments/[attachmentId]/route');
const { INTERNAL_SECRET_HEADER } = await import('@/lib/api/internal');
const { NextRequest } = await import('next/server');

const SECRET = 'expected-secret-value';
const ATTACHMENT = '01938a2b-0000-7000-8000-000000000001';

describe('server-side calls to public API endpoints identify the Next server', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv('INTERNAL_API_SECRET', SECRET);
    vi.stubEnv('FRONTEND_REVALIDATE_SECRET', 'revalidate-secret-is-not-sent');
    vi.stubEnv('API_INTERNAL_URL', 'http://api.internal:4000');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const headersOfCall = () => new Headers(fetchMock.mock.calls[0]![1]?.headers);

  it('the public page loader sends the internal secret', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(getPublicPage('release-notes')).resolves.toBeNull();
    expect(fetchMock.mock.calls[0]![0]).toBe('http://api.internal:4000/api/v1/public/pages/release-notes');
    expect(headersOfCall().get(INTERNAL_SECRET_HEADER)).toBe(SECRET);
  });

  it('the public image redirect sends the internal secret', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://storage.example/signed' } }));
    const response = await GET(new NextRequest(`http://localhost:3000/api/public/pages/release-notes/attachments/${ATTACHMENT}`), {
      params: Promise.resolve({ slug: 'release-notes', attachmentId: ATTACHMENT }),
    });
    expect(response.status).toBe(302);
    expect(headersOfCall().get(INTERNAL_SECRET_HEADER)).toBe(SECRET);
  });
});
