import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { ContentChangeNotifier, RevalidatePageJob } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { PageRevalidationProcessor, REVALIDATE_SECRET_HEADER } from '../../src/modules/documents/page-revalidation.processor.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

function setup(fetchImpl: typeof fetch) {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  const db = fakeDatabase({
    document: new FakeTable([['id']]),
    documentPublication: new FakeTable([['slug']]),
  });
  db.document.insert({ id: 'doc-1', contentVersion: 7 });
  db.documentPublication.insert({ documentId: 'doc-1', slug: 'notes-abc123', revalidatedVersion: 3 });
  const order: string[] = [];
  vi.mocked(fetch).mockImplementation(async (...args) => {
    order.push('fetch');
    return fetchImpl(...args);
  });
  const notifier = {
    invalidatePublicPage: vi.fn(async (slug: string) => {
      order.push(`invalidate:${slug}`);
    }),
  };
  const processor = new PageRevalidationProcessor(db as unknown as PrismaService, notifier as unknown as ContentChangeNotifier, {
    url: 'https://frontend.test',
    internalUrl: 'https://frontend.test',
    revalidateSecret: 'secret-value',
    internalApiSecret: 'internal-secret-value',
  });
  const job = { data: { documentId: 'doc-1', slug: 'notes-abc123', correlationId: 'corr-1' }, attemptsMade: 0 };
  return { db, processor, order, job: job as unknown as Job<RevalidatePageJob> };
}

describe('on-demand page revalidation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('calls the frontend revalidate endpoint with the secret and records the revalidated version', async () => {
    const ctx = setup(async () => new Response('{"revalidated":true}', { status: 200 }));
    await ctx.processor.process(ctx.job);

    const fetchMock = vi.mocked(fetch);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://frontend.test/api/revalidate');
    const request = init ?? {};
    const headers = request.headers as Record<string, string>;
    expect(request.method).toBe('POST');
    expect(headers[REVALIDATE_SECRET_HEADER]).toBe('secret-value');
    expect(headers['x-correlation-id']).toBe('corr-1');
    expect(JSON.parse(request.body as string)).toEqual({ slug: 'notes-abc123' });
    expect(ctx.db.documentPublication.rows[0]).toMatchObject({ revalidatedVersion: 7 });
  });

  it('drops the API cache of the page before asking Next to regenerate it', async () => {
    const ctx = setup(async () => new Response('{"revalidated":true}', { status: 200 }));
    await ctx.processor.process(ctx.job);
    expect(ctx.order).toEqual(['invalidate:notes-abc123', 'fetch']);
  });

  it('throws on a failed revalidation so the queue retries, leaving the version untouched', async () => {
    const ctx = setup(async () => new Response('nope', { status: 500 }));
    await expect(ctx.processor.process(ctx.job)).rejects.toThrow(/failed with HTTP 500/);
    expect(ctx.db.documentPublication.rows[0]).toMatchObject({ revalidatedVersion: 3 });
  });
});
