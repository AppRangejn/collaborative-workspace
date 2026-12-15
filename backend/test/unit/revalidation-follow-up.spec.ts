import { describe, expect, it, vi } from 'vitest';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { ClsService } from 'nestjs-cls';
import { PAGE_REVALIDATION_DEBOUNCE_MS, PAGE_REVALIDATION_FOLLOW_UP_MS } from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';

function setup() {
  const queue = { add: vi.fn(async () => undefined) };
  const redis = { incr: vi.fn(async () => 1) };
  const notifier = new ContentChangeNotifier(
    {} as PrismaService,
    { isActive: () => false } as unknown as ClsService,
    redis as unknown as Redis,
    { add: vi.fn() } as unknown as Queue,
    queue as unknown as Queue,
    { add: vi.fn() } as unknown as Queue,
    { add: vi.fn() } as unknown as Queue,
  );
  return { notifier, queue, redis };
}

describe('public page revalidation scheduling', () => {
  it('an immediate revalidation is followed by a delayed one that catches a regeneration racing with it', async () => {
    const { notifier, queue, redis } = setup();
    await notifier.enqueueRevalidation('doc-1', 'notes-abc', { immediate: true });
    expect(redis.incr).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledTimes(2);
    const calls = queue.add.mock.calls as unknown as [string, unknown, Record<string, unknown> | undefined][];
    expect(calls[0]![2]).toBeUndefined();
    expect(calls[1]![2]).toMatchObject({ delay: PAGE_REVALIDATION_FOLLOW_UP_MS, deduplication: { id: 'revalidate-follow-up:notes-abc' } });
  });

  it('edits keep the single debounced job', async () => {
    const { notifier, queue } = setup();
    await notifier.enqueueRevalidation('doc-1', 'notes-abc');
    expect(queue.add).toHaveBeenCalledTimes(1);
    const calls = queue.add.mock.calls as unknown as [string, unknown, Record<string, unknown>][];
    expect(calls[0]![2]).toMatchObject({ delay: PAGE_REVALIDATION_DEBOUNCE_MS });
  });
});
