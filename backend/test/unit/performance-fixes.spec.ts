import type { ExecutionContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { ClsService } from 'nestjs-cls';
import { describe, expect, it, vi } from 'vitest';
import { UnthrottledForInternalCaller } from '../../src/common/decorators/internal-caller.decorator.js';
import {
  INTERNAL_SECRET_HEADER,
  PAGE_REVALIDATION_DEBOUNCE_MS,
  SEARCH_INDEX_DEBOUNCE_MS,
} from '../../src/constants/index.js';
import { isInternalSecret, skipThrottleForInternalCaller } from '../../src/infrastructure/throttler/internal-caller.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { AttachmentsService } from '../../src/modules/documents/attachments.service.js';
import { documentMetadataSelect } from '../../src/modules/documents/documents.service.js';

const SECRET = 'internal-secret-value';

@UnthrottledForInternalCaller()
class MarkedController {
  handle(): void {}
}

class PlainController {
  handle(): void {}
}

function httpContext(controller: new () => { handle(): void }, headers: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => controller.prototype.handle,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

describe('throttle bypass for the Next server', () => {
  it('accepts only the exact shared secret', () => {
    expect(isInternalSecret(SECRET, SECRET)).toBe(true);
    expect(isInternalSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(isInternalSecret('', SECRET)).toBe(false);
    expect(isInternalSecret(undefined, SECRET)).toBe(false);
    expect(isInternalSecret(['a'], SECRET)).toBe(false);
    expect(isInternalSecret('', '')).toBe(false);
  });

  it('skips the throttle only on marked routes and only with the secret', () => {
    expect(skipThrottleForInternalCaller(httpContext(MarkedController, { [INTERNAL_SECRET_HEADER]: SECRET }), SECRET)).toBe(true);
    expect(skipThrottleForInternalCaller(httpContext(MarkedController, {}), SECRET)).toBe(false);
    expect(skipThrottleForInternalCaller(httpContext(MarkedController, { [INTERNAL_SECRET_HEADER]: 'guess' }), SECRET)).toBe(false);
    expect(skipThrottleForInternalCaller(httpContext(PlainController, { [INTERNAL_SECRET_HEADER]: SECRET }), SECRET)).toBe(false);
  });
});

describe('public image lookup', () => {
  const ATTACHMENT = '01938a2b-0000-7000-8000-000000000001';

  function setup(blocks: unknown[]) {
    const findFirst = vi.fn(async () => ({ id: ATTACHMENT, storageKey: 'w/d/a', fileName: 'a.png' }));
    const publicPage = vi.fn(async () => ({ blocks }));
    const presignDownload = vi.fn(async () => 'https://storage.example/signed');
    const service = new AttachmentsService(
      { attachment: { findFirst } } as never,
      {} as never,
      {} as never,
      { presignDownload } as never,
      { publicPage } as never,
    );
    return { service, findFirst, publicPage, presignDownload };
  }

  it('takes the blocks from the cached public page and does not load the document content', async () => {
    const { service, findFirst, publicPage } = setup([{ id: 'b1', type: 'image', attachmentId: ATTACHMENT, alt: '' }]);
    await expect(service.publicUrl('notes-abc', ATTACHMENT)).resolves.toBe('https://storage.example/signed');
    expect(publicPage).toHaveBeenCalledWith('notes-abc');
    const args = (findFirst.mock.calls as unknown as [{ select: Record<string, unknown>; include?: unknown }][])[0]![0];
    expect(args.include).toBeUndefined();
    expect(Object.keys(args.select).sort()).toEqual(['fileName', 'id', 'storageKey']);
  });

  it('refuses an image that is no longer in the published content', async () => {
    const { service, presignDownload } = setup([{ id: 'p1', type: 'paragraph', content: [] }]);
    await expect(service.publicUrl('notes-abc', ATTACHMENT)).rejects.toMatchObject({ status: 404 });
    expect(presignDownload).not.toHaveBeenCalled();
  });
});

describe('document metadata reads', () => {
  it('never select the projected content', () => {
    expect(documentMetadataSelect).not.toHaveProperty('contentText');
    expect(documentMetadataSelect).not.toHaveProperty('contentBlocks');
  });
});

describe('background job debouncing', () => {
  function setup() {
    const searchQueue = { add: vi.fn(async () => undefined) };
    const revalidationQueue = { add: vi.fn(async () => undefined) };
    const notifier = new ContentChangeNotifier(
      {} as PrismaService,
      { isActive: () => false } as unknown as ClsService,
      { incr: vi.fn(async () => 1) } as unknown as Redis,
      searchQueue as unknown as Queue,
      revalidationQueue as unknown as Queue,
      { add: vi.fn() } as unknown as Queue,
      { add: vi.fn() } as unknown as Queue,
    );
    return { notifier, searchQueue, revalidationQueue };
  }

  const optionsOf = (queue: { add: ReturnType<typeof vi.fn> }) =>
    (queue.add.mock.calls as unknown as [string, unknown, { delay: number; deduplication: Record<string, unknown> }][])[0]![2];

  it('indexing runs at most once per window and frees the window before the job reads the database', async () => {
    const { notifier, searchQueue } = setup();
    await notifier.enqueueIndex('doc-1');
    const options = optionsOf(searchQueue);
    expect(options.delay).toBe(SEARCH_INDEX_DEBOUNCE_MS);
    expect(options.deduplication).not.toHaveProperty('extend');
    expect(options.deduplication).not.toHaveProperty('replace');
    expect(options.deduplication.ttl as number).toBeLessThan(options.delay);
  });

  it('page revalidation after edits follows the same rule', async () => {
    const { notifier, revalidationQueue } = setup();
    await notifier.enqueueRevalidation('doc-1', 'notes-abc');
    const options = optionsOf(revalidationQueue);
    expect(options.delay).toBe(PAGE_REVALIDATION_DEBOUNCE_MS);
    expect(options.deduplication).not.toHaveProperty('extend');
    expect(options.deduplication).not.toHaveProperty('replace');
    expect(options.deduplication.ttl as number).toBeLessThan(options.delay);
  });
});
