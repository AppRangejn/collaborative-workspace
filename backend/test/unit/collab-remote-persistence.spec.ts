import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { COLLAB_PUBLISH_BATCH_MS, COLLAB_REMOTE_CONFIRM_MS } from '../../src/constants/index.js';
import type { CollabEvent } from '../../src/modules/collab-gateway/bus/collab-events.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';

type Handler = (event: CollabEvent) => void | Promise<void>;

class Hub {
  readonly buses: FakeBus[] = [];

  deliver(event: CollabEvent): void {
    for (const bus of this.buses) bus.receive(event);
  }
}

class FakeBus {
  readonly handlers = new Map<string, Handler[]>();
  online = true;

  constructor(
    readonly instanceId: string,
    private readonly hub: Hub,
  ) {
    hub.buses.push(this);
  }

  on(type: string, handler: Handler): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  publish(event: CollabEvent): Promise<void> {
    if (this.online) this.hub.deliver(event);
    return Promise.resolve();
  }

  receive(event: CollabEvent): void {
    if (!this.online) return;
    for (const handler of this.handlers.get(event.type) ?? []) void handler(event);
  }

  isRestoreLocked(): Promise<boolean> {
    return Promise.resolve(false);
  }

  markLive(): Promise<void> {
    return Promise.resolve();
  }
}

class FakeStore {
  readonly persisted: Uint8Array[] = [];
  hang = false;

  constructor(private readonly base: Uint8Array) {}

  load() {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, this.base);
    return Promise.resolve({ doc, pendingUpdates: 0 });
  }

  append(documentId: string, update: Uint8Array) {
    if (this.hang) return new Promise<never>(() => undefined);
    this.persisted.push(update);
    return Promise.resolve({ documentId, workspaceId: 'w', contentVersion: 1, titleChanged: false, contentChanged: true, stored: true, publicationSlug: null });
  }
}

const metric = () => ({ inc: () => undefined, dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

function instance(id: string, hub: Hub, base: Uint8Array) {
  const store = new FakeStore(base);
  const bus = new FakeBus(id, hub);
  const service = new CollabSessionService(
    store as never,
    { lastSnapshotAt: () => Promise.resolve(new Date()), createSnapshot: () => Promise.resolve() } as never,
    { contentChanged: () => Promise.resolve(), enqueueProjection: () => Promise.resolve() } as never,
    {} as never,
    bus as never,
    { sessions: metric(), connections: metric(), updatesApplied: metric(), updatesRejected: metric(), updatesPublished: metric(), flushes: metric(), flushDuration: metric() } as never,
    { persistDebounceMs: 50, snapshotIntervalMs: 3_600_000, compactionThreshold: 200, flushConcurrency: 5 } as never,
  );
  service.onModuleInit();
  return { service, store, bus };
}

type SessionLike = { doc: Y.Doc };

const open = (service: CollabSessionService) =>
  (service as unknown as { getOrLoad(d: string, w: string): Promise<SessionLike> }).getOrLoad('doc-1', 'w');

const textOf = (updates: Uint8Array[], base: Uint8Array): string => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, base);
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc.getText('t').toJSON();
};

describe('collab sessions on several gateway instances', () => {
  let base: Uint8Array;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const seed = new Y.Doc();
    seed.getText('t').insert(0, 'base ');
    base = Y.encodeStateAsUpdate(seed);
  });

  afterEach(() => vi.useRealTimers());

  it('another instance saves an edit whose author instance died before writing it', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);
    const sessionB = await open(b.service);

    a.store.hang = true;
    sessionA.doc.getText('t').insert(5, 'typed on A');
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);
    a.bus.online = false;
    expect(sessionB.doc.getText('t').toJSON()).toBe('base typed on A');

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS / 2);
    expect(b.store.persisted).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS);
    expect(b.store.persisted).toHaveLength(1);
    expect(textOf(b.store.persisted, base)).toBe('base typed on A');
  });

  it('does not write the edit twice when the author instance saved it in time', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);
    await open(b.service);

    sessionA.doc.getText('t').insert(5, 'saved by A');
    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS * 2);

    expect(a.store.persisted).toHaveLength(1);
    expect(b.store.persisted).toHaveLength(0);
  });

  it('writes unconfirmed remote edits when its own session shuts down', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);
    await open(b.service);

    a.store.hang = true;
    sessionA.doc.getText('t').insert(5, 'before shutdown');
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);
    a.bus.online = false;

    await b.service.onModuleDestroy();
    expect(textOf(b.store.persisted, base)).toBe('base before shutdown');
  });

  it('saves a later edit when the author dies after an earlier edit was confirmed', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);
    await open(b.service);

    sessionA.doc.getText('t').insert(5, 'X');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.store.persisted).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS - 6_000);
    a.store.hang = true;
    sessionA.doc.getText('t').insert(6, 'Y');
    await vi.advanceTimersByTimeAsync(COLLAB_PUBLISH_BATCH_MS);
    a.bus.online = false;

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS * 2);
    expect(b.store.persisted).toHaveLength(1);
    expect(textOf([...a.store.persisted, ...b.store.persisted], base)).toBe('base XY');
  });

  it('does not write a sync answer again when the answering instance has already saved everything', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);

    sessionA.doc.getText('t').insert(5, 'saved by A');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.store.persisted).toHaveLength(1);

    const sessionB = await open(b.service);
    expect(sessionB.doc.getText('t').toJSON()).toBe('base saved by A');

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS * 2);
    expect(b.store.persisted).toHaveLength(0);
  });

  it('writes a sync answer itself when the answering instance still had unsaved edits and died', async () => {
    const hub = new Hub();
    const a = instance('a', hub, base);
    const b = instance('b', hub, base);
    const sessionA = await open(a.service);

    a.store.hang = true;
    sessionA.doc.getText('t').insert(5, 'unsaved on A');
    await vi.advanceTimersByTimeAsync(0);

    const sessionB = await open(b.service);
    a.bus.online = false;
    expect(sessionB.doc.getText('t').toJSON()).toBe('base unsaved on A');

    await vi.advanceTimersByTimeAsync(COLLAB_REMOTE_CONFIRM_MS * 2);
    expect(textOf(b.store.persisted, base)).toBe('base unsaved on A');
  });
});
