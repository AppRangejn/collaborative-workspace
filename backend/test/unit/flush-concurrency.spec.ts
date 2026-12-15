import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { ConcurrencyLimiter } from '../../src/common/utils/concurrency-limiter.js';
import { collabConfig } from '../../src/config/collab.config.js';
import { databaseConfig } from '../../src/config/database.config.js';
import {
  COLLAB_TX_MAX_WAIT_MS,
  COLLAB_TX_TIMEOUT_MS,
  DEFAULT_DATABASE_POOL_SIZE,
} from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('ConcurrencyLimiter', () => {
  it('runs at most the limit at once and starts queued tasks in order', async () => {
    const limiter = new ConcurrencyLimiter(3);
    const gates = Array.from({ length: 8 }, deferred);
    const started: number[] = [];
    let inFlight = 0;
    let peak = 0;
    const runs = gates.map((gate, index) =>
      limiter.run(async () => {
        started.push(index);
        inFlight++;
        peak = Math.max(peak, inFlight);
        await gate.promise;
        inFlight--;
        return index;
      }),
    );

    await tick();
    expect(started).toEqual([0, 1, 2]);
    expect(limiter.running).toBe(3);
    expect(limiter.queued).toBe(5);

    gates[1].resolve();
    await tick();
    expect(started).toEqual([0, 1, 2, 3]);

    for (const gate of gates) gate.resolve();
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(peak).toBe(3);
    expect(limiter.running).toBe(0);
    expect(limiter.queued).toBe(0);
  });

  it('frees the slot when a task fails', async () => {
    const limiter = new ConcurrencyLimiter(1);
    await expect(
      limiter.run(() => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    await expect(limiter.run(() => Promise.resolve('next'))).resolves.toBe(
      'next',
    );
    expect(limiter.running).toBe(0);
  });

  it('rejects a limit that is not a positive integer', () => {
    expect(() => new ConcurrencyLimiter(0)).toThrow();
    expect(() => new ConcurrencyLimiter(Number.NaN)).toThrow();
  });
});

describe('collab room flushes share a bounded number of database writes', () => {
  const metric = () => ({
    inc: () => undefined,
    dec: () => undefined,
    set: () => undefined,
    startTimer: () => () => undefined,
  });

  function gateway(flushConcurrency: number) {
    const gate = deferred();
    const store = {
      inFlight: 0,
      peak: 0,
      persisted: [] as string[],
      load: () => Promise.resolve({ doc: new Y.Doc(), pendingUpdates: 0 }),
      async append(documentId: string) {
        store.inFlight++;
        store.peak = Math.max(store.peak, store.inFlight);
        await gate.promise;
        store.inFlight--;
        store.persisted.push(documentId);
        return {
          documentId,
          workspaceId: 'w',
          contentVersion: 1,
          titleChanged: false,
          contentChanged: true,
          stored: true,
          publicationSlug: null,
        };
      },
    };
    const service = new CollabSessionService(
      store as never,
      {
        lastSnapshotAt: () => Promise.resolve(new Date()),
        createSnapshot: () => Promise.resolve(),
      } as never,
      { contentChanged: () => Promise.resolve(), enqueueProjection: () => Promise.resolve() } as never,
      {} as never,
      {
        instanceId: 'a',
        on: () => undefined,
        publish: () => Promise.resolve(),
        markLive: () => Promise.resolve(),
        isRestoreLocked: () => Promise.resolve(false),
      } as never,
      {
        sessions: metric(),
        connections: metric(),
        updatesApplied: metric(),
        updatesRejected: metric(),
        updatesPublished: metric(),
        flushes: metric(),
        flushDuration: metric(),
      } as never,
      {
        persistDebounceMs: 60_000,
        snapshotIntervalMs: 3_600_000,
        compactionThreshold: 200,
        flushConcurrency,
      } as never,
    );
    const open = (documentId: string) =>
      (
        service as unknown as {
          getOrLoad(d: string, w: string): Promise<{ doc: Y.Doc }>;
        }
      ).getOrLoad(documentId, 'w');
    return { service, store, gate, open };
  }

  it('forty rooms flushing together never hold more than the limit of writes at once and all get saved', async () => {
    const { service, store, gate, open } = gateway(5);
    const rooms = Array.from({ length: 40 }, (_, index) => `doc-${index}`);
    for (const room of rooms)
      (await open(room)).doc.getText('t').insert(0, room);

    const flushes = rooms.map((room) => service.flush(room));
    await tick();
    expect(store.inFlight).toBe(5);

    gate.resolve();
    expect(await Promise.all(flushes)).toEqual(rooms.map(() => true));
    expect(store.peak).toBe(5);
    expect([...store.persisted].sort()).toEqual([...rooms].sort());
  });
});

describe('database pool and CRDT transaction settings', () => {
  const original = process.env.DATABASE_POOL_SIZE;
  afterEach(() => {
    if (original === undefined) delete process.env.DATABASE_POOL_SIZE;
    else process.env.DATABASE_POOL_SIZE = original;
  });

  it('room flushes get half of the configured pool', () => {
    process.env.DATABASE_POOL_SIZE = '16';
    expect(databaseConfig().poolSize).toBe(16);
    expect(collabConfig().flushConcurrency).toBe(8);
  });

  it('falls back to the default pool when the variable is not set', () => {
    delete process.env.DATABASE_POOL_SIZE;
    expect(databaseConfig().poolSize).toBe(DEFAULT_DATABASE_POOL_SIZE);
    expect(collabConfig().flushConcurrency).toBe(
      DEFAULT_DATABASE_POOL_SIZE / 2,
    );
  });

  it('the CRDT projection waits for a pool connection longer than the Prisma default', async () => {
    let updateId = 0;
    const db = fakeDatabase({
      document: new FakeTable([['id']]),
      documentState: new FakeTable([['documentId']]),
      documentUpdate: new FakeTable([['documentId', 'updateHash']], () => ({
        id: ++updateId,
      })),
    });
    db.document.insert({
      id: 'doc-1',
      workspaceId: 'ws-1',
      title: 'Doc',
      contentVersion: 0,
    });
    const options: unknown[] = [];
    const transaction = (
      db as unknown as { $transaction: (...args: unknown[]) => unknown }
    ).$transaction.bind(db);
    (
      db as unknown as { $transaction: (...args: unknown[]) => unknown }
    ).$transaction = (...args: unknown[]) => {
      options.push(args[1]);
      return transaction(...args);
    };
    const store = new CrdtStoreService(
      db as unknown as PrismaService,
      {
        persistDebounceMs: 0,
        compactionThreshold: 100,
        snapshotIntervalMs: 0,
      } as never,
    );
    const doc = new Y.Doc();
    doc.getText('title').insert(0, 'Doc');

    await store.append('doc-1', Y.encodeStateAsUpdate(doc), null);
    await store.project('doc-1');

    expect(options).toContainEqual({
      maxWait: COLLAB_TX_MAX_WAIT_MS,
      timeout: COLLAB_TX_TIMEOUT_MS,
    });
    expect(COLLAB_TX_MAX_WAIT_MS).toBeGreaterThan(2_000);
  });
});
