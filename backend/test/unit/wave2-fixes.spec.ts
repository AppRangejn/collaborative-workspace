import { HttpStatus } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { ClsService } from 'nestjs-cls';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  DEBOUNCE_RELEASE_MARGIN_MS,
  DOCUMENT_PROJECTION_DEBOUNCE_MS,
  JOBS,
  UNPROJECTED_GRACE_MS,
  UNPROJECTED_SWEEP_BATCH,
  UNPROJECTED_SWEEP_EVERY_MS,
  WS_CLOSE,
  YDOC_FIELDS,
} from '../../src/constants/index.js';
import { SnapshotStateEncoding } from '../../src/generated/prisma/enums.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { CollabEvent } from '../../src/modules/collab-gateway/bus/collab-events.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { DocumentProjectionService } from '../../src/modules/collab-gateway/persistence/document-projection.service.js';
import { DocumentVersionsService } from '../../src/modules/collab-gateway/persistence/document-versions.service.js';
import { decodeSnapshotState, encodeSnapshotState } from '../../src/modules/collab-gateway/persistence/snapshot-codec.js';
import { DocumentCompactionProcessor } from '../../src/modules/documents/document-compaction.processor.js';
import { DocumentProjectionProcessor } from '../../src/modules/documents/document-projection.processor.js';
import { AttachmentsCleanupService } from '../../src/modules/documents/attachments-cleanup.service.js';
import { UPLOADS_PREFIX } from '../../src/infrastructure/storage/storage.service.js';
import { WorkspacesService } from '../../src/modules/workspaces/workspaces.service.js';

function pageDoc(text: string): Y.Doc {
  const doc = new Y.Doc();
  doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Page');
  const paragraph = new Y.XmlElement('paragraph');
  const xmlText = new Y.XmlText();
  xmlText.insert(0, text);
  paragraph.insert(0, [xmlText]);
  doc.getXmlFragment(YDOC_FIELDS.CONTENT).push([paragraph]);
  return doc;
}

describe('version snapshots are stored with zstd', () => {
  it('round-trips a Yjs state and keeps every edit (no gc: false needed)', async () => {
    const doc = pageDoc('lorem ipsum '.repeat(2_000));
    const raw = Y.encodeStateAsUpdate(doc);

    const encoded = await encodeSnapshotState(raw);
    expect(encoded.stateEncoding).toBe(SnapshotStateEncoding.ZSTD);
    expect(encoded.state.byteLength).toBeLessThan(raw.byteLength / 2);

    const decoded = await decodeSnapshotState(encoded.state, encoded.stateEncoding);
    expect(Buffer.from(decoded).equals(Buffer.from(raw))).toBe(true);
  });

  it('reads snapshots written before compression as raw bytes', async () => {
    const raw = Y.encodeStateAsUpdate(pageDoc('old snapshot'));
    expect(await decodeSnapshotState(raw, SnapshotStateEncoding.RAW)).toBe(raw);
  });
});

describe('projection and compaction run as background jobs', () => {
  const job = (documentId: string, retry: { attemptsMade?: number; stalledCounter?: number } = {}) =>
    ({
      name: JOBS.PROJECT_DOCUMENT,
      data: { documentId, correlationId: 'c-1' },
      attemptsMade: retry.attemptsMade ?? 0,
      stalledCounter: retry.stalledCounter ?? 0,
    }) as never;

  function projection(result: object | null, compactionThreshold = 100) {
    const store = {
      project: vi.fn(() => Promise.resolve(result)),
      unprojectedDocuments: vi.fn(() => Promise.resolve(['doc-a', 'doc-b'])),
      compactionThreshold,
    };
    const notifier = {
      contentChanged: vi.fn(() => Promise.resolve()),
      enqueueCompaction: vi.fn(() => Promise.resolve()),
      enqueueProjection: vi.fn(() => Promise.resolve()),
    };
    const service = new DocumentProjectionService(store as never, notifier as never);
    const queue = { upsertJobScheduler: vi.fn(() => Promise.resolve()) };
    return { processor: new DocumentProjectionProcessor(service, queue as never), service, store, notifier, queue };
  }

  const result = (overrides: object = {}) => ({
    documentId: 'doc-1',
    workspaceId: 'ws-1',
    contentVersion: 4,
    contentChanged: true,
    titleChanged: true,
    publicationSlug: 'notes-abc',
    pendingUpdates: 3,
    ...overrides,
  });

  it('a changed projection fans out to indexing, the tree and the public page', async () => {
    const { processor, notifier } = projection(result());
    await processor.process(job('doc-1'));
    expect(notifier.contentChanged).toHaveBeenCalledWith('doc-1', 'ws-1', { treeChanged: true, publicationSlug: 'notes-abc' });
    expect(notifier.enqueueCompaction).not.toHaveBeenCalled();
  });

  it('an unchanged projection notifies nobody', async () => {
    const { processor, notifier } = projection(result({ contentChanged: false, titleChanged: false }));
    await processor.process(job('doc-1'));
    expect(notifier.contentChanged).not.toHaveBeenCalled();
  });

  it('a retried job fans out again: the failed attempt may have committed the projection first', async () => {
    for (const retry of [{ attemptsMade: 1 }, { stalledCounter: 1 }]) {
      const { processor, notifier } = projection(result({ contentChanged: false, titleChanged: false }));
      await processor.process(job('doc-1', retry));
      expect(notifier.contentChanged).toHaveBeenCalledWith('doc-1', 'ws-1', { treeChanged: true, publicationSlug: 'notes-abc' });
    }
  });

  it('a version saved through the projection service fans out the change it projected', async () => {
    const { service, notifier } = projection(result({ titleChanged: false }));
    await service.project('doc-1');
    expect(notifier.contentChanged).toHaveBeenCalledWith('doc-1', 'ws-1', { treeChanged: false, publicationSlug: 'notes-abc' });
  });

  it('the periodic sweep re-enqueues documents whose projection was lost', async () => {
    const { processor, store, notifier, queue } = projection(null);
    await processor.onApplicationBootstrap();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      JOBS.SWEEP_UNPROJECTED_UPDATES,
      { every: UNPROJECTED_SWEEP_EVERY_MS },
      { name: JOBS.SWEEP_UNPROJECTED_UPDATES },
    );
    await processor.process({ name: JOBS.SWEEP_UNPROJECTED_UPDATES, data: {} } as never);
    expect(store.unprojectedDocuments).toHaveBeenCalledWith(UNPROJECTED_GRACE_MS, UNPROJECTED_SWEEP_BATCH);
    expect(notifier.enqueueProjection.mock.calls).toEqual([['doc-a'], ['doc-b']]);
    expect(store.project).not.toHaveBeenCalled();
  });

  it('a long update log schedules a compaction job instead of compacting inline', async () => {
    const { processor, notifier } = projection(result({ pendingUpdates: 100 }), 100);
    await processor.process(job('doc-1'));
    expect(notifier.enqueueCompaction).toHaveBeenCalledWith('doc-1');
  });

  it('a document deleted before the job ran is skipped', async () => {
    const { processor, notifier } = projection(null);
    await processor.process(job('gone'));
    expect(notifier.contentChanged).not.toHaveBeenCalled();
    expect(notifier.enqueueCompaction).not.toHaveBeenCalled();
  });

  it('the compaction job folds the log of its document', async () => {
    const store = { compact: vi.fn(() => Promise.resolve(42)) };
    await new DocumentCompactionProcessor(store as never).process(job('doc-1'));
    expect(store.compact).toHaveBeenCalledWith('doc-1');
  });

  it('projection jobs are debounced per document; an explicit request runs at once', async () => {
    const projectionQueue = { add: vi.fn(() => Promise.resolve()) };
    const notifier = new ContentChangeNotifier(
      {} as PrismaService,
      { isActive: () => false } as unknown as ClsService,
      {} as Redis,
      {} as Queue,
      {} as Queue,
      projectionQueue as unknown as Queue,
      {} as Queue,
    );
    await notifier.enqueueProjection('doc-1');
    await notifier.enqueueProjection('doc-1', { immediate: true });

    const calls = projectionQueue.add.mock.calls as unknown as [string, { documentId: string }, object | undefined][];
    expect(calls[0]).toEqual([
      JOBS.PROJECT_DOCUMENT,
      expect.objectContaining({ documentId: 'doc-1' }),
      {
        delay: DOCUMENT_PROJECTION_DEBOUNCE_MS,
        deduplication: { id: 'project:doc-1', ttl: DOCUMENT_PROJECTION_DEBOUNCE_MS - DEBOUNCE_RELEASE_MARGIN_MS },
      },
    ]);
    expect(calls[1]?.[2]).toBeUndefined();
  });
});

describe('restoring a version locks editing', () => {
  async function versionsService(options: { locked?: boolean; failAppend?: boolean } = {}) {
    const snapshotState = await encodeSnapshotState(Y.encodeStateAsUpdate(pageDoc('old')));
    const prisma = {
      documentSnapshot: {
        findFirst: vi.fn(() => Promise.resolve({ id: 'snap-1', documentId: 'doc-1', ...snapshotState })),
        create: vi.fn(({ data }: { data: object }) => Promise.resolve({ id: 'backup-1', ...data })),
        findMany: vi.fn(() => Promise.resolve([])),
        deleteMany: vi.fn(() => Promise.resolve({ count: 0 })),
      },
      document: { findUniqueOrThrow: vi.fn(() => Promise.resolve({ contentVersion: 7, title: 'Page' })) },
    };
    const store = {
      load: vi.fn(() => Promise.resolve({ doc: pageDoc('current'), pendingUpdates: 0 })),
      append: vi.fn(() => (options.failAppend ? Promise.reject(new Error('db down')) : Promise.resolve({ stored: true }))),
    };
    const order: string[] = [];
    const bus = {
      instanceId: 'api',
      acquireRestoreLock: vi.fn(() => {
        order.push('lock');
        return Promise.resolve(options.locked ? null : 'token-1');
      }),
      releaseRestoreLock: vi.fn(() => {
        order.push('unlock');
        return Promise.resolve();
      }),
      requestFlush: vi.fn((_documentId: string, flushOptions: { reason?: string }) => {
        order.push(`flush:${flushOptions.reason ?? ''}`);
        return Promise.resolve('flushed');
      }),
      publish: vi.fn((event: CollabEvent) => {
        order.push(event.type);
        return Promise.resolve();
      }),
    };
    const notifier = { enqueueProjection: vi.fn(() => Promise.resolve()) };
    const service = new DocumentVersionsService(prisma as never, store as never, bus as never, notifier as never, {} as never);
    return { service, store, bus, notifier, order };
  }

  it('a second restore while one is running gets 409 and touches nothing', async () => {
    const { service, store, bus } = await versionsService({ locked: true });
    await expect(service.restore('doc-1', 'snap-1', 'user-1')).rejects.toMatchObject({ status: HttpStatus.CONFLICT });
    expect(bus.requestFlush).not.toHaveBeenCalled();
    expect(store.append).not.toHaveBeenCalled();
    expect(bus.releaseRestoreLock).not.toHaveBeenCalled();
  });

  it('flushes live sessions in restore mode, applies the restore, then unlocks and tells the gateways', async () => {
    const { service, store, notifier, order } = await versionsService();
    await service.restore('doc-1', 'snap-1', 'user-1');

    expect(order).toEqual(['lock', 'flush:restore', 'document-update', 'restore-finished', 'unlock']);
    expect(store.append).toHaveBeenCalledWith('doc-1', expect.any(Uint8Array), 'user-1');
    expect(notifier.enqueueProjection).toHaveBeenCalledWith('doc-1', { immediate: true });
  });

  it('a failed restore still releases the lock so editing resumes', async () => {
    const { service, bus, order } = await versionsService({ failAppend: true });
    await expect(service.restore('doc-1', 'snap-1', 'user-1')).rejects.toThrow('db down');
    expect(bus.releaseRestoreLock).toHaveBeenCalledWith('doc-1', 'token-1');
    expect(order.slice(-2)).toEqual(['restore-finished', 'unlock']);
  });
});

describe('collab sessions during a restore', () => {
  const metric = () => ({ inc: () => undefined, dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

  function sessions(restoreLocked: boolean) {
    const handlers = new Map<string, ((event: CollabEvent) => unknown)[]>();
    const bus = {
      instanceId: 'a',
      on: (type: string, handler: (event: CollabEvent) => unknown) => handlers.set(type, [...(handlers.get(type) ?? []), handler]),
      publish: () => Promise.resolve(),
      markLive: () => Promise.resolve(),
      isRestoreLocked: vi.fn(() => Promise.resolve(restoreLocked)),
    };
    const service = new CollabSessionService(
      {
        load: () => Promise.resolve({ doc: new Y.Doc(), pendingUpdates: 0 }),
        append: (documentId: string) => Promise.resolve({ documentId, stored: true }),
      } as never,
      { lastSnapshotAt: () => Promise.resolve(new Date()), createSnapshot: () => Promise.resolve() } as never,
      { enqueueProjection: () => Promise.resolve() } as never,
      {} as never,
      bus as never,
      {
        sessions: metric(),
        connections: metric(),
        updatesApplied: metric(),
        updatesRejected: metric(),
        updatesPublished: metric(),
        flushes: metric(),
        flushDuration: metric(),
      } as never,
      { persistDebounceMs: 50, snapshotIntervalMs: 3_600_000, compactionThreshold: 200, flushConcurrency: 5 } as never,
    );
    service.onModuleInit();
    const emit = async (event: CollabEvent) => {
      for (const handler of handlers.get(event.type) ?? []) await handler(event);
    };
    return { service, emit };
  }

  const connection = (userId: string) => ({
    socket: { readyState: 1, OPEN: 1, close: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn() },
    userId,
    displayName: userId,
    canEdit: true,
    awarenessIds: new Set<number>(),
  });

  it('a connection that arrives while the restore lock is held is closed with RESTORING', async () => {
    const { service } = sessions(true);
    const late = connection('late');
    await service.join('doc-1', 'ws-1', late as never);
    expect(late.socket.close).toHaveBeenCalledWith(WS_CLOSE.RESTORING, expect.any(String));
  });

  it('a restore flush closes connected editors and refuses joins until the restore is finished', async () => {
    const { service, emit } = sessions(false);
    const open = await (service as unknown as { getOrLoad(d: string, w: string): Promise<{ connections: Map<unknown, unknown> }> })
      .getOrLoad('doc-1', 'ws-1');
    const editor = connection('editor');
    open.connections.set(editor.socket, editor);

    await emit({ type: 'flush-request', documentId: 'doc-1', requestId: 'r-1', reason: 'restore' });
    expect(editor.socket.close).toHaveBeenCalledWith(WS_CLOSE.RESTORING, expect.any(String));

    const during = connection('during');
    await service.join('doc-1', 'ws-1', during as never);
    expect(during.socket.close).toHaveBeenCalledWith(WS_CLOSE.RESTORING, expect.any(String));

    await emit({ type: 'restore-finished', documentId: 'doc-1' });
    const after = connection('after');
    await service.join('doc-1', 'ws-1', after as never);
    expect(after.socket.close).not.toHaveBeenCalledWith(WS_CLOSE.RESTORING, expect.any(String));
  });
});

describe('deleting a workspace', () => {
  it('stops live sessions before the rows go away and leaves file removal to a background job', async () => {
    const order: string[] = [];
    const prisma = {
      document: {
        findMany: vi.fn(() =>
          Promise.resolve([
            { id: 'doc-1', publication: { slug: 'notes-abc' } },
            { id: 'doc-2', publication: null },
          ]),
        ),
      },
      workspace: {
        delete: vi.fn(() => {
          order.push('delete');
          return Promise.resolve();
        }),
      },
    };
    const bus = {
      publish: vi.fn((event: CollabEvent) => {
        order.push(event.type);
        return Promise.resolve();
      }),
    };
    const notifier = { enqueueRevalidation: vi.fn(() => Promise.resolve()) };
    const storageQueue = {
      add: vi.fn(() => {
        order.push('storage-job');
        return Promise.resolve();
      }),
    };
    const service = new WorkspacesService(
      prisma as never,
      { requireRole: () => Promise.resolve() } as never,
      bus as never,
      notifier as never,
      storageQueue as never,
    );

    await service.remove('owner', 'ws-1');

    expect(order).toEqual(['documents-deleted', 'delete', 'documents-deleted', 'storage-job']);
    expect(bus.publish).toHaveBeenCalledWith({ type: 'documents-deleted', documentIds: ['doc-1', 'doc-2'] });
    expect(notifier.enqueueRevalidation).toHaveBeenCalledWith('doc-1', 'notes-abc', { immediate: true });
    expect(storageQueue.add).toHaveBeenCalledWith(
      JOBS.CLEANUP_WORKSPACE_STORAGE,
      { workspaceId: 'ws-1' },
      { jobId: 'workspace-storage-ws-1' },
    );
  });

  it('the storage job removes both prefixes and fails loudly so BullMQ retries', async () => {
    const deletePrefix = vi.fn((prefix: string) => Promise.resolve(prefix.startsWith('ws-1/') ? 3 : 2));
    const cleanup = new AttachmentsCleanupService({} as never, { deletePrefix } as never, {} as never);
    expect(await cleanup.removeWorkspaceFiles('ws-1')).toBe(5);
    expect(deletePrefix.mock.calls.map(([prefix]) => prefix)).toEqual(['ws-1/', `${UPLOADS_PREFIX}ws-1/`]);

    deletePrefix.mockRejectedValueOnce(new Error('s3 down'));
    await expect(cleanup.removeWorkspaceFiles('ws-1')).rejects.toThrow('s3 down');
  });
});
