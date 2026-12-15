import type { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import * as encoding from 'lib0/encoding';
import type { ClsService } from 'nestjs-cls';
import { describe, expect, it, vi } from 'vitest';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { CACHE_TTL_SECONDS } from '../../src/constants/index.js';
import {
  DocumentAccessLevel,
  WorkspaceRole,
} from '../../src/generated/prisma/enums.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { withCommands } from '../../src/infrastructure/redis/redis-commands.js';
import { RedisThrottlerStorage } from '../../src/infrastructure/throttler/redis-throttler.storage.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { DocumentAccessService } from '../../src/modules/documents/access/document-access.service.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';
import { PublicationService } from '../../src/modules/documents/publication.service.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

describe('the publication is resolved inside the write transaction', () => {
  it('the projection returns the slug of a published document', async () => {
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
      title: '',
      contentVersion: 0,
      publication: { slug: 'notes-abc' },
    });
    const store = new CrdtStoreService(
      db as unknown as PrismaService,
      {
        persistDebounceMs: 0,
        compactionThreshold: 100,
        snapshotIntervalMs: 0,
      } as never,
    );
    const doc = new Y.Doc();
    doc.getText('title').insert(0, 'Notes');
    expect(
      await store.append('doc-1', Y.encodeStateAsUpdate(doc), null),
    ).toMatchObject({ stored: true });
    expect(await store.project('doc-1')).toMatchObject({
      contentChanged: true,
      publicationSlug: 'notes-abc',
    });
    expect(
      await store.append('doc-1', Y.encodeStateAsUpdate(doc), null),
    ).toMatchObject({ stored: false });
    expect(await store.project('doc-1')).toMatchObject({
      contentChanged: false,
      publicationSlug: 'notes-abc',
    });
  });

  function notifier() {
    const findUnique = vi.fn(async () => ({ slug: 'looked-up' }));
    const revalidationQueue = { add: vi.fn(async () => undefined) };
    const service = new ContentChangeNotifier(
      { documentPublication: { findUnique } } as unknown as PrismaService,
      { isActive: () => false } as unknown as ClsService,
      { incr: vi.fn(async () => 1) } as unknown as Redis,
      { add: vi.fn(async () => undefined) } as unknown as Queue,
      revalidationQueue as unknown as Queue,
      { add: vi.fn(async () => undefined) } as unknown as Queue,
      { add: vi.fn(async () => undefined) } as unknown as Queue,
    );
    const revalidatedSlugs = () =>
      (
        revalidationQueue.add.mock.calls as unknown as [
          string,
          { slug: string },
        ][]
      ).map(([, job]) => job.slug);
    return { service, findUnique, revalidatedSlugs };
  }

  it('a known slug is used without another query', async () => {
    const { service, findUnique, revalidatedSlugs } = notifier();
    await service.contentChanged('doc-1', 'ws-1', {
      treeChanged: false,
      publicationSlug: 'notes-abc',
    });
    expect(findUnique).not.toHaveBeenCalled();
    expect(revalidatedSlugs()).toEqual(['notes-abc']);
  });

  it('a known absence of publication skips the query and the revalidation', async () => {
    const { service, findUnique, revalidatedSlugs } = notifier();
    await service.contentChanged('doc-1', 'ws-1', {
      treeChanged: false,
      publicationSlug: null,
    });
    expect(findUnique).not.toHaveBeenCalled();
    expect(revalidatedSlugs()).toEqual([]);
  });

  it('callers that do not know the publication still get it looked up', async () => {
    const { service, findUnique, revalidatedSlugs } = notifier();
    await service.contentChanged('doc-1', 'ws-1', { treeChanged: false });
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(revalidatedSlugs()).toEqual(['looked-up']);
  });
});

describe('versioned cache reads take one Redis round trip', () => {
  const versionedRedis = (value: string | null, version = '7') => ({
    readVersionedCache: vi.fn(async () => [version, value]),
    throttleIncrement: vi.fn(),
    get: vi.fn(),
    set: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
  });

  it('the document tree is served from cache with a single command', async () => {
    const redis = versionedRedis(JSON.stringify([{ id: 'doc-1' }]));
    const findMany = vi.fn();
    const service = new DocumentsService(
      { document: { findMany } } as never,
      {
        workspacePermissions: vi.fn(async () => ({
          workspaceRole: WorkspaceRole.EDITOR,
          seesEverything: true,
          permissions: new Map(),
        })),
      } as never,
      { requireMember: vi.fn(async () => undefined) } as never,
      {} as never,
      {} as never,
      {} as never,
      redis as never,
      {} as never,
    );
    await expect(service.tree('user-1', 'ws-1')).resolves.toEqual([
      { id: 'doc-1' },
    ]);
    expect(redis.readVersionedCache).toHaveBeenCalledWith(
      'cache:tree-version:ws-1',
      'cache:tree:ws-1:',
    );
    expect(redis.get).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('a public page cache miss is written under the version read in the same command', async () => {
    const redis = versionedRedis(null);
    const now = new Date();
    const findUnique = vi.fn(async () => ({
      publishedAt: now,
      document: {
        title: 'Notes',
        contentText: 'Body',
        contentBlocks: [],
        contentVersion: 3,
        updatedAt: now,
        deletedAt: null,
      },
    }));
    const service = new PublicationService(
      { documentPublication: { findUnique } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      redis as never,
      {} as never,
    );
    await expect(service.publicPage('notes-abc')).resolves.toMatchObject({
      slug: 'notes-abc',
      title: 'Notes',
    });
    expect(redis.readVersionedCache).toHaveBeenCalledWith(
      'cache:public-page-version:notes-abc',
      'cache:public-page:notes-abc:',
    );
    expect(redis.get).not.toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      'cache:public-page:notes-abc:7',
      expect.any(String),
      'EX',
      CACHE_TTL_SECONDS.PUBLIC_PAGE,
    );
  });
});

describe('rate limiting sends the script by its hash', () => {
  it('registers the Lua scripts as ioredis commands', () => {
    const redis = new Redis({ lazyConnect: true });
    try {
      const commands = withCommands(redis);
      expect(typeof commands.throttleIncrement).toBe('function');
      expect(typeof commands.readVersionedCache).toBe('function');
      expect(withCommands(redis)).toBe(commands);
    } finally {
      redis.disconnect();
    }
  });

  it('the throttler storage uses the registered command instead of EVAL', async () => {
    const redis = {
      readVersionedCache: vi.fn(),
      throttleIncrement: vi.fn(async () => [11, 59_500, 1, 30_000]),
      eval: vi.fn(),
    };
    const storage = new RedisThrottlerStorage(redis as never);
    await expect(
      storage.increment('ip:1.2.3.4', 60_000, 10, 30_000, 'default'),
    ).resolves.toEqual({
      totalHits: 11,
      timeToExpire: 60,
      isBlocked: true,
      timeToBlockExpire: 30,
    });
    expect(redis.throttleIncrement).toHaveBeenCalledWith(
      'throttle:default:ip:1.2.3.4:hits',
      'throttle:default:ip:1.2.3.4:block',
      60_000,
      10,
      30_000,
    );
    expect(redis.eval).not.toHaveBeenCalled();
  });
});

describe('presence is not echoed back to its sender', () => {
  const MESSAGE_AWARENESS = 1;

  function fakeSocket() {
    const handlers = new Map<string, ((data: Buffer) => void)[]>();
    return {
      OPEN: 1,
      readyState: 1,
      send: vi.fn((_message: Uint8Array, callback?: (error?: Error) => void) =>
        callback?.(),
      ),
      close: vi.fn(),
      on: vi.fn((event: string, handler: (data: Buffer) => void) =>
        handlers.set(event, [...(handlers.get(event) ?? []), handler]),
      ),
      off: vi.fn(),
      emit: (event: string, data: Uint8Array) => {
        for (const handler of handlers.get(event) ?? [])
          handler(Buffer.from(data));
      },
    };
  }

  const awarenessSent = (socket: ReturnType<typeof fakeSocket>) =>
    (socket.send.mock.calls as unknown as [Uint8Array][]).filter(
      ([message]) => message[0] === MESSAGE_AWARENESS,
    ).length;

  it('other people in the room receive a cursor update, its author does not', async () => {
    const metric = () => ({
      inc: () => undefined,
      dec: () => undefined,
      set: () => undefined,
      startTimer: () => () => undefined,
    });
    const service = new CollabSessionService(
      { load: async () => ({ doc: new Y.Doc(), pendingUpdates: 0 }) } as never,
      { lastSnapshotAt: async () => null } as never,
      {} as never,
      {} as never,
      {
        instanceId: 'a',
        on: () => undefined,
        publish: async () => undefined,
        markLive: async () => undefined,
        isRestoreLocked: async () => false,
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
        persistDebounceMs: 50,
        snapshotIntervalMs: 3_600_000,
        compactionThreshold: 200,
        flushConcurrency: 5,
      } as never,
    );
    const author = fakeSocket();
    const reader = fakeSocket();
    const connection = (
      socket: ReturnType<typeof fakeSocket>,
      userId: string,
    ) => ({
      socket: socket as never,
      userId,
      displayName: userId,
      canEdit: true,
      awarenessIds: new Set<number>(),
    });
    await service.join('doc-1', 'ws-1', connection(author, 'author'));
    await service.join('doc-1', 'ws-1', connection(reader, 'reader'));
    author.send.mockClear();
    reader.send.mockClear();

    const local = new awarenessProtocol.Awareness(new Y.Doc());
    local.setLocalState({
      user: { name: 'author', color: '#112233' },
      cursor: null,
    });
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(local, [local.clientID]),
    );
    author.emit('message', encoding.toUint8Array(encoder));

    expect(awarenessSent(reader)).toBe(1);
    expect(awarenessSent(author)).toBe(0);
    await service.onModuleDestroy();
    local.destroy();
  });
});

describe('notification recipients are checked in one batch', () => {
  function access(
    document: { workspaceId: string; deletedAt: Date | null } | null,
  ) {
    const prisma = {
      $queryRaw: vi.fn(async () =>
        document
          ? [{ id: 'doc-1', workspace_id: document.workspaceId, deleted_at: document.deletedAt, member_access: null, share_level: null }]
          : [],
      ),
      workspaceMember: {
        findMany: vi.fn(async () => [
          { userId: 'viewer', role: WorkspaceRole.VIEWER },
          { userId: 'editor', role: WorkspaceRole.EDITOR },
        ]),
      },
      documentShare: {
        findMany: vi.fn(async () => [
          { userId: 'guest', level: DocumentAccessLevel.VIEW },
        ]),
      },
    };
    return { service: new DocumentAccessService(prisma as never), prisma };
  }

  it('keeps members and people the page is shared with, drops everyone else, with three queries in total', async () => {
    const { service, prisma } = access({
      workspaceId: 'ws-1',
      deletedAt: null,
    });
    const viewers = await service.viewersAmong('doc-1', [
      'viewer',
      'editor',
      'guest',
      'removed',
      'viewer',
    ]);
    expect([...viewers].sort()).toEqual(['editor', 'guest', 'viewer']);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.workspaceMember.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.documentShare.findMany).toHaveBeenCalledTimes(1);
  });

  it('nobody is notified about a deleted page', async () => {
    const { service, prisma } = access({
      workspaceId: 'ws-1',
      deletedAt: new Date(),
    });
    expect((await service.viewersAmong('doc-1', ['editor'])).size).toBe(0);
    expect(prisma.workspaceMember.findMany).not.toHaveBeenCalled();
  });

  it('no queries for an empty recipient list', async () => {
    const { service, prisma } = access({
      workspaceId: 'ws-1',
      deletedAt: null,
    });
    expect((await service.viewersAmong('doc-1', [])).size).toBe(0);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});
