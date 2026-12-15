import { WorkerHost } from '@nestjs/bullmq';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as Y from 'yjs';
import { TokenBucket } from '../../src/common/utils/token-bucket.js';
import { sha256Hex } from '../../src/common/utils/crypto.util.js';
import { appConfig } from '../../src/config/app.config.js';
import { redisConfig } from '../../src/config/redis.config.js';
import {
  CACHE_FILL,
  COLLAB_HANDSHAKE_BURST,
  COLLAB_PUBLISH_BATCH_MS,
  REDIS_CACHE,
  REDIS_CLIENT,
} from '../../src/constants/index.js';
import { QueueWorkersRunner } from '../../src/infrastructure/queue/queue-workers.runner.js';
import { createCacheRedis } from '../../src/infrastructure/redis/redis.module.js';
import { readThroughVersionedCache } from '../../src/infrastructure/redis/versioned-cache.js';
import { RedisThrottlerStorage } from '../../src/infrastructure/throttler/redis-throttler.storage.js';
import { RefreshTokensCleanupProcessor } from '../../src/modules/auth/refresh-tokens-cleanup.processor.js';
import { BillingWebhookProcessor } from '../../src/modules/billing/billing-webhook.processor.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { CollabGateway } from '../../src/modules/collab-gateway/collab.gateway.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { AttachmentsCleanupProcessor } from '../../src/modules/documents/attachments-cleanup.processor.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';
import { PageRevalidationProcessor } from '../../src/modules/documents/page-revalidation.processor.js';
import { PublicationService } from '../../src/modules/documents/publication.service.js';
import { NotificationsProcessor } from '../../src/modules/notifications/notifications.processor.js';
import { SearchIndexProcessor } from '../../src/modules/search-sync/search-index.processor.js';
import { fakeTicketStore, freshTicket } from './support/fake-ticket-store.js';

const metric = () => ({ inc: vi.fn(), dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

describe('local edits are merged before they go to other gateway instances', () => {
  type Published = { type: string; update?: string; hashes?: string[] };

  function gateway() {
    const published: Published[] = [];
    const persisted: Uint8Array[] = [];
    const metrics = {
      sessions: metric(),
      connections: metric(),
      updatesApplied: metric(),
      updatesRejected: metric(),
      updatesPublished: metric(),
      flushes: metric(),
      flushDuration: metric(),
    };
    const service = new CollabSessionService(
      {
        load: () => Promise.resolve({ doc: new Y.Doc(), pendingUpdates: 0 }),
        append: (documentId: string, update: Uint8Array) => {
          persisted.push(update);
          return Promise.resolve({ documentId, workspaceId: 'w', contentVersion: 1, titleChanged: false, contentChanged: true, stored: true, publicationSlug: null });
        },
      } as never,
      { lastSnapshotAt: () => Promise.resolve(new Date()), createSnapshot: () => Promise.resolve() } as never,
      { contentChanged: () => Promise.resolve(), enqueueProjection: () => Promise.resolve() } as never,
      {} as never,
      {
        instanceId: 'a',
        on: () => undefined,
        publish: (event: Published) => {
          published.push(event);
          return Promise.resolve();
        },
        markLive: () => Promise.resolve(),
        isRestoreLocked: () => Promise.resolve(false),
      } as never,
      metrics as never,
      { persistDebounceMs: 60_000, snapshotIntervalMs: 3_600_000, compactionThreshold: 200, flushConcurrency: 5 } as never,
    );
    const open = () =>
      (service as unknown as { getOrLoad(d: string, w: string): Promise<{ doc: Y.Doc }> }).getOrLoad('doc-1', 'w');
    const updates = () => published.filter((event) => event.type === 'document-update');
    return { service, published, updates, persisted, metrics, open };
  }

  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
  afterEach(() => vi.useRealTimers());

  it('fifty keystrokes inside one window become a single Redis message with the same content', async () => {
    const { updates, metrics, open } = gateway();
    const session = await open();
    for (let i = 0; i < 50; i++) session.doc.getText('t').insert(i, 'x');

    expect(updates()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);

    expect(updates()).toHaveLength(1);
    expect(metrics.updatesPublished.inc).toHaveBeenCalledTimes(1);
    const remote = new Y.Doc();
    Y.applyUpdate(remote, new Uint8Array(Buffer.from(updates()[0]!.update!, 'base64')));
    expect(remote.getText('t').toJSON()).toBe('x'.repeat(50));
  });

  it('edits keep flowing in later windows', async () => {
    const { updates, open } = gateway();
    const session = await open();
    session.doc.getText('t').insert(0, 'a');
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);
    session.doc.getText('t').insert(1, 'b');
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);
    expect(updates()).toHaveLength(2);
  });

  it('a save before the window closes publishes first, and the confirmation names the published update', async () => {
    const { service, published, updates, persisted, open } = gateway();
    const session = await open();
    session.doc.getText('t').insert(0, 'hello');
    session.doc.getText('t').insert(5, ' world');

    await service.flush('doc-1');

    expect(updates()).toHaveLength(1);
    expect(persisted).toHaveLength(1);
    const sent = sha256Hex(new Uint8Array(Buffer.from(updates()[0]!.update!, 'base64')));
    const confirmation = published.find((event) => event.type === 'updates-persisted');
    expect(confirmation?.hashes).toContain(sent);
    expect(published.indexOf(updates()[0]!)).toBeLessThan(published.indexOf(confirmation!));
  });
});

describe('WebSocket handshake rate limit', () => {
  it('a token bucket allows the burst, then refills at the configured rate', () => {
    let now = 0;
    const bucket = new TokenBucket(10, 3, () => now);
    expect([bucket.tryTake(), bucket.tryTake(), bucket.tryTake(), bucket.tryTake()]).toEqual([true, true, true, false]);
    expect(bucket.retryAfterSeconds()).toBe(1);
    now += 100;
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
    now += 10_000;
    expect([bucket.tryTake(), bucket.tryTake(), bucket.tryTake(), bucket.tryTake()]).toEqual([true, true, true, false]);
  });

  it('a reconnect storm past the burst gets 503 with Retry-After before any database work', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let user = 0;
    const verify = vi.fn(() => Promise.resolve(freshTicket(`u${user++}`)));
    const resolve = vi.fn(() => Promise.resolve(null));
    const metrics = { handshakesThrottled: metric(), ticketsReplayed: metric() };
    const gateway = new CollabGateway(
      {} as never,
      { verifyCollabTicket: verify } as never,
      { resolve } as never,
      {} as never,
      {} as never,
      metrics as never,
      { corsOrigins: [] } as never,
      fakeTicketStore() as never,
    );
    const responses: string[] = [];
    const upgrade = (gateway as unknown as { handleUpgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> }).handleUpgrade.bind(gateway);
    const socket = () => ({ write: (data: string) => responses.push(data), destroy: () => undefined });
    const req = { url: '/collab/0190c1d2-7a3b-7c4d-8e5f-0a1b2c3d4e5f?ticket=t', headers: {} };

    for (let i = 0; i < COLLAB_HANDSHAKE_BURST + 5; i++) await upgrade(req, socket(), Buffer.alloc(0));

    expect(resolve).toHaveBeenCalledTimes(COLLAB_HANDSHAKE_BURST);
    const throttled = responses.filter((response) => response.startsWith('HTTP/1.1 503'));
    expect(throttled).toHaveLength(5);
    expect(throttled[0]).toContain('Retry-After: 1');
    expect(metrics.handshakesThrottled.inc).toHaveBeenCalledTimes(5);
  });
});

describe('queue workers run in their own process', () => {
  const processors = [
    SearchIndexProcessor,
    BillingWebhookProcessor,
    PageRevalidationProcessor,
    NotificationsProcessor,
    AttachmentsCleanupProcessor,
    RefreshTokensCleanupProcessor,
  ];

  it('no processor starts consuming by itself when the module loads', () => {
    for (const processor of processors) {
      expect(Reflect.getMetadata('bullmq:worker_metadata', processor)).toMatchObject({ autorun: false });
    }
  });

  function hosts() {
    return ['search-index', 'notifications'].map((name) => {
      const worker = { name, isRunning: vi.fn(() => false), run: vi.fn(() => new Promise<void>(() => undefined)) };
      const host = Object.assign(Object.create(WorkerHost.prototype) as WorkerHost, { _worker: worker });
      return { host, worker };
    });
  }

  const discovery = (items: ReturnType<typeof hosts>) => ({
    getProviders: () => [{ instance: {} }, { instance: null }, ...items.map(({ host }) => ({ instance: host }))],
  });

  it('the worker process starts every queue', () => {
    const items = hosts();
    new QueueWorkersRunner(discovery(items) as never, { queueWorkersEnabled: true }).onApplicationBootstrap();
    for (const { worker } of items) expect(worker.run).toHaveBeenCalledTimes(1);
  });

  it('the API with workers disabled only enqueues', () => {
    const items = hosts();
    new QueueWorkersRunner(discovery(items) as never, { queueWorkersEnabled: false }).onApplicationBootstrap();
    for (const { worker } of items) expect(worker.run).not.toHaveBeenCalled();
  });

  describe('QUEUE_WORKERS_ENABLED', () => {
    const original = process.env.QUEUE_WORKERS_ENABLED;
    afterEach(() => {
      if (original === undefined) delete process.env.QUEUE_WORKERS_ENABLED;
      else process.env.QUEUE_WORKERS_ENABLED = original;
    });

    it('defaults to running workers in the same process, as in local development and tests', () => {
      delete process.env.QUEUE_WORKERS_ENABLED;
      expect(appConfig().queueWorkersEnabled).toBe(true);
      process.env.QUEUE_WORKERS_ENABLED = 'false';
      expect(appConfig().queueWorkersEnabled).toBe(false);
    });
  });
});

describe('cache lives in its own Redis', () => {
  const original = { url: process.env.REDIS_URL, cache: process.env.REDIS_CACHE_URL };
  afterEach(() => {
    for (const [name, value] of [
      ['REDIS_URL', original.url],
      ['REDIS_CACHE_URL', original.cache],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('falls back to the main Redis when no cache URL is set', () => {
    process.env.REDIS_URL = 'redis://main:6379';
    delete process.env.REDIS_CACHE_URL;
    const config = redisConfig();
    const main = {};
    const open = vi.fn();
    expect(config.cacheUrl).toBe('redis://main:6379');
    expect(createCacheRedis(config, main as never, open)).toBe(main);
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a separate connection for a separate cache URL', () => {
    process.env.REDIS_URL = 'redis://main:6379';
    process.env.REDIS_CACHE_URL = 'redis://cache:6379';
    const dedicated = {};
    const open = vi.fn(() => dedicated);
    expect(createCacheRedis(redisConfig(), {} as never, open as never)).toBe(dedicated);
    expect(open).toHaveBeenCalledWith('redis://cache:6379');
  });

  const injectedTokens = (target: object): unknown[] =>
    ((Reflect.getMetadata('self:paramtypes', target) ?? []) as { param: unknown }[]).map((entry) => entry.param);

  it('cached values and their version counters use the cache Redis, rate limits stay on the main one', () => {
    for (const service of [DocumentsService, PublicationService, ContentChangeNotifier]) {
      expect(injectedTokens(service)).toContain(REDIS_CACHE);
      expect(injectedTokens(service)).not.toContain(REDIS_CLIENT);
    }
    expect(injectedTokens(RedisThrottlerStorage)).toContain(REDIS_CLIENT);
  });
});

class FakeCacheRedis {
  readonly values = new Map<string, string>();
  readonly expiries = new Map<string, number>();
  version = '3';

  throttleIncrement() {
    return Promise.resolve([0, 0, 0, 0]);
  }

  readVersionedCache(_versionKey: string, prefix: string) {
    return Promise.resolve([this.version, this.values.get(prefix + this.version) ?? null]);
  }

  set(key: string, value: string, ...args: (string | number)[]) {
    if (args.includes('NX') && this.values.has(key)) return Promise.resolve(null);
    this.values.set(key, value);
    return Promise.resolve('OK');
  }

  mget(...keys: string[]) {
    return Promise.resolve(keys.map((key) => this.values.get(key) ?? null));
  }

  del(key: string) {
    return Promise.resolve(this.values.delete(key) ? 1 : 0);
  }
}

describe('a cache miss fills the cache once', () => {
  const keys = { versionKey: 'cache:tree-version:w', prefix: 'cache:tree:w:', ttlSeconds: 300 };

  it('twenty requests that miss together run one database query and all get its result', async () => {
    const redis = new FakeCacheRedis();
    let release!: () => void;
    const load = vi.fn(() => new Promise<string[]>((resolve) => (release = () => resolve(['node']))));

    const reads = Array.from({ length: 20 }, () => readThroughVersionedCache(redis as never, keys, load));
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    release();

    expect(await Promise.all(reads)).toEqual(Array.from({ length: 20 }, () => ['node']));
    expect(load).toHaveBeenCalledTimes(1);
    expect(redis.values.get('cache:tree:w:3')).toBe('["node"]');
    expect(redis.values.has(`cache:tree:w:3${CACHE_FILL.LOCK_SUFFIX}`)).toBe(false);
  });

  it('a failed fill releases the lock, so waiters and the next request query the database themselves', async () => {
    const redis = new FakeCacheRedis();
    const failing = vi.fn(() => Promise.reject(new Error('not found')));
    const waiting = vi.fn(() => Promise.resolve(['fresh']));

    const owner = readThroughVersionedCache(redis as never, keys, failing);
    const waiter = readThroughVersionedCache(redis as never, keys, waiting);

    await expect(owner).rejects.toThrow('not found');
    await expect(waiter).resolves.toEqual(['fresh']);
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it('a stuck filler delays others by at most the wait limit', async () => {
    vi.useFakeTimers();
    const redis = new FakeCacheRedis();
    redis.values.set(`cache:tree:w:3${CACHE_FILL.LOCK_SUFFIX}`, '1');
    const load = vi.fn(() => Promise.resolve(['direct']));

    const read = readThroughVersionedCache(redis as never, keys, load);
    await vi.advanceTimersByTimeAsync(CACHE_FILL.WAIT_MS + CACHE_FILL.POLL_MS);

    await expect(read).resolves.toEqual(['direct']);
    expect(load).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('a new version is filled separately from the old one', async () => {
    const redis = new FakeCacheRedis();
    redis.values.set('cache:tree:w:3', '["old"]');
    redis.version = '4';
    const load = vi.fn(() => Promise.resolve(['new']));
    await expect(readThroughVersionedCache(redis as never, keys, load)).resolves.toEqual(['new']);
    expect(redis.values.get('cache:tree:w:4')).toBe('["new"]');
  });
});
