import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { WS_CLOSE, YDOC_FIELDS } from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import type { CollabEvent } from '../../src/modules/collab-gateway/bus/collab-events.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { DocumentAccessService } from '../../src/modules/documents/access/document-access.service.js';
import { NO_PERMISSIONS, resolveDocumentPermissions } from '../../src/modules/documents/access/permissions.js';
import { DocumentAccessLevel, WorkspaceRole } from '../../src/generated/prisma/enums.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

function crdtStore() {
  let updateId = 0;
  const db = fakeDatabase({
    document: new FakeTable([['id']]),
    documentState: new FakeTable([['documentId']]),
    documentUpdate: new FakeTable([['documentId', 'updateHash']], () => ({ id: ++updateId })),
    user: new FakeTable([['id']]),
  });
  db.user.insert({ id: 'user-1' });
  db.user.insert({ id: 'user-2' });
  db.document.insert({ id: 'doc-1', workspaceId: 'ws-1', title: 'Doc', contentVersion: 0, contentHash: null });
  const store = new CrdtStoreService(db as unknown as PrismaService, {
    persistDebounceMs: 0,
    compactionThreshold: 100,
    snapshotIntervalMs: 0,
    flushConcurrency: 5,
  });
  return { db, store };
}

/** Appends an update and runs the background projection, like flush + the projection job. */
async function persist(store: CrdtStoreService, update: Uint8Array, editorId: string | null) {
  const appended = await store.append('doc-1', update, editorId);
  const projected = await store.project('doc-1');
  return { ...appended, ...projected };
}

function paragraph(doc: Y.Doc, text: string): void {
  const element = new Y.XmlElement('paragraph');
  const xmlText = new Y.XmlText();
  xmlText.insert(0, text);
  element.insert(0, [xmlText]);
  doc.getXmlFragment(YDOC_FIELDS.CONTENT).push([element]);
}

describe('CrdtStoreService skips rewriting an unchanged projection', () => {
  it('an edit that leaves the visible content the same is stored in the log but does not rewrite the document', async () => {
    const { db, store } = crdtStore();
    const doc = new Y.Doc();
    doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Doc');
    paragraph(doc, 'hello');
    const first = await persist(store, Y.encodeStateAsUpdate(doc), 'user-1');
    expect(first).toMatchObject({ stored: true, contentChanged: true, contentVersion: 1 });

    const before = Y.encodeStateVector(doc);
    doc.transact(() => {
      paragraph(doc, 'typo');
      const content = doc.getXmlFragment(YDOC_FIELDS.CONTENT);
      content.delete(content.length - 1, 1);
    });
    const updateSpy = vi.spyOn(db.document, 'update');
    const noop = await persist(store, Y.encodeStateAsUpdate(doc, before), 'user-2');

    expect(noop).toMatchObject({ stored: true, contentChanged: false, titleChanged: false, contentVersion: 1 });
    expect(updateSpy).not.toHaveBeenCalled();
    expect(db.documentUpdate.rows).toHaveLength(2);
    expect(db.document.rows[0]).toMatchObject({ contentText: 'hello', lastEditedById: 'user-1' });
  });

  it('a real edit after a skipped one still bumps the version and rewrites the projection', async () => {
    const { db, store } = crdtStore();
    const doc = new Y.Doc();
    doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Doc');
    paragraph(doc, 'one');
    await persist(store, Y.encodeStateAsUpdate(doc), null);
    await persist(store, Y.encodeStateAsUpdate(doc), null);

    const before = Y.encodeStateVector(doc);
    paragraph(doc, 'two');
    const change = await persist(store, Y.encodeStateAsUpdate(doc, before), 'user-1');

    expect(change).toMatchObject({ contentChanged: true, contentVersion: 2 });
    expect(db.document.rows[0]?.contentText).toContain('two');
  });

  it('a title-only change counts as a content change and marks the tree as changed', async () => {
    const { store } = crdtStore();
    const doc = new Y.Doc();
    doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Doc');
    paragraph(doc, 'body');
    await persist(store, Y.encodeStateAsUpdate(doc), null);

    const before = Y.encodeStateVector(doc);
    doc.getText(YDOC_FIELDS.TITLE).insert(3, ' v2');
    const change = await persist(store, Y.encodeStateAsUpdate(doc, before), null);

    expect(change).toMatchObject({ contentChanged: true, titleChanged: true, contentVersion: 2 });
  });
});

const metric = () => ({ inc: () => undefined, dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

function sessionService(options: { stored?: boolean; access?: object } = {}) {
  const handlers = new Map<string, ((event: CollabEvent) => unknown)[]>();
  const notifier = { enqueueProjection: vi.fn(() => Promise.resolve()) };
  const store = {
    load: () => Promise.resolve({ doc: new Y.Doc(), pendingUpdates: 0 }),
    append: (documentId: string) => Promise.resolve({ documentId, stored: options.stored ?? true }),
  };
  const bus = {
    instanceId: 'a',
    on: (type: string, handler: (event: CollabEvent) => unknown) => handlers.set(type, [...(handlers.get(type) ?? []), handler]),
    publish: () => Promise.resolve(),
    markLive: () => Promise.resolve(),
    isRestoreLocked: () => Promise.resolve(false),
  };
  const service = new CollabSessionService(
    store as never,
    { lastSnapshotAt: () => Promise.resolve(new Date()), createSnapshot: () => Promise.resolve() } as never,
    notifier as never,
    (options.access ?? {}) as never,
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
  return { service, notifier, emit };
}

type TestSession = { doc: Y.Doc; connections: Map<unknown, unknown> };

const open = (service: CollabSessionService) =>
  (service as unknown as { getOrLoad(d: string, w: string): Promise<TestSession> }).getOrLoad('doc-1', 'ws-1');

describe('CollabSessionService after a flush', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
  afterEach(() => vi.useRealTimers());

  it('schedules a projection even when the update was already in the log (the first writer may have died)', async () => {
    const { service, notifier } = sessionService({ stored: false });
    const session = await open(service);
    session.doc.getText('t').insert(0, 'x');
    await service.flush('doc-1');
    expect(notifier.enqueueProjection).toHaveBeenCalledWith('doc-1');
  });

  it('a failed projection enqueue does not fail the flush or skip the snapshot check', async () => {
    const { service, notifier } = sessionService({ stored: true });
    notifier.enqueueProjection.mockImplementationOnce(() => Promise.reject(new Error('redis down')));
    const session = await open(service);
    session.doc.getText('t').insert(0, 'x');
    await expect(service.flush('doc-1')).resolves.toBe(true);
  });

  it('schedules a debounced projection after storing a new update', async () => {
    const { service, notifier } = sessionService({ stored: true });
    const session = await open(service);
    session.doc.getText('t').insert(0, 'x');
    await service.flush('doc-1');
    expect(notifier.enqueueProjection).toHaveBeenCalledTimes(1);
    expect(notifier.enqueueProjection).toHaveBeenCalledWith('doc-1');
  });
});

describe('access re-check in collab sessions', () => {
  function connection(userId: string, canEdit: boolean, shareToken?: string) {
    const socket = { readyState: 1, OPEN: 1, close: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn() };
    return { socket, userId, displayName: userId, canEdit, shareToken, awarenessIds: new Set<number>() };
  }

  const viewer = resolveDocumentPermissions({ workspaceRole: WorkspaceRole.VIEWER, shareLevel: null, linkLevel: null, deleted: false });
  const editor = resolveDocumentPermissions({ workspaceRole: WorkspaceRole.EDITOR, shareLevel: null, linkLevel: null, deleted: false });

  async function setup(connections: ReturnType<typeof connection>[], permissions: Record<string, typeof viewer>) {
    const access = {
      permissionsAmong: vi.fn((_documentId: string, userIds: string[]) =>
        Promise.resolve(new Map(userIds.filter((id) => permissions[id]).map((id) => [id, permissions[id]!]))),
      ),
      resolve: vi.fn(({ userId }: { userId: string }) =>
        Promise.resolve({ permissions: permissions[userId] ?? NO_PERMISSIONS, linkExpiresAt: null }),
      ),
    };
    const { service, emit } = sessionService({ access });
    const session = await open(service);
    for (const item of connections) session.connections.set(item.socket, item);
    return { access, emit };
  }

  it('a change for one member re-checks only that member', async () => {
    const changed = connection('demoted', true);
    const others = Array.from({ length: 20 }, (_, index) => connection(`member-${index}`, true));
    const { access, emit } = await setup([changed, ...others], { demoted: viewer });

    await emit({ type: 'access-changed', workspaceId: 'ws-1', userIds: ['demoted'] });

    expect(access.permissionsAmong).toHaveBeenCalledTimes(1);
    expect(access.permissionsAmong).toHaveBeenCalledWith('doc-1', ['demoted']);
    expect(access.resolve).not.toHaveBeenCalled();
    expect(changed.socket.close).toHaveBeenCalledWith(WS_CLOSE.PERMISSIONS_CHANGED, 'Permissions changed');
    for (const other of others) expect(other.socket.close).not.toHaveBeenCalled();
  });

  it('without a user list every connection is re-checked with one batched query plus one per share link', async () => {
    const kept = connection('editor', true);
    const removed = connection('removed', true);
    const guest = connection('guest', false, 'link-token');
    const { access, emit } = await setup([kept, removed, guest], { editor, guest: viewer });

    await emit({ type: 'access-changed', documentIds: ['doc-1'] });

    expect(access.permissionsAmong).toHaveBeenCalledTimes(1);
    expect(access.permissionsAmong.mock.calls[0]?.[1]).toEqual(['editor', 'removed']);
    expect(access.resolve).toHaveBeenCalledTimes(1);
    expect(kept.socket.close).not.toHaveBeenCalled();
    expect(guest.socket.close).not.toHaveBeenCalled();
    expect(removed.socket.close).toHaveBeenCalledWith(WS_CLOSE.FORBIDDEN, 'Access revoked');
  });
});

describe('DocumentAccessService.permissionsAmong', () => {
  it('resolves members and direct shares for many users with three queries', async () => {
    const prisma = {
      $queryRaw: vi.fn(() =>
        Promise.resolve([{ id: 'doc-1', workspace_id: 'ws-1', deleted_at: null, member_access: null, share_level: null }]),
      ),
      workspaceMember: { findMany: vi.fn(() => Promise.resolve([{ userId: 'editor', role: WorkspaceRole.EDITOR }])) },
      documentShare: { findMany: vi.fn(() => Promise.resolve([{ userId: 'guest', level: DocumentAccessLevel.COMMENT }])) },
    };
    const service = new DocumentAccessService(prisma as never);

    const result = await service.permissionsAmong('doc-1', ['editor', 'guest', 'stranger', 'editor']);

    expect(result.get('editor')?.canEdit).toBe(true);
    expect(result.get('guest')).toMatchObject({ canView: true, canComment: true, canEdit: false });
    expect(result.get('stranger')?.canView).toBe(false);
    expect(prisma.workspaceMember.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.documentShare.findMany).toHaveBeenCalledTimes(1);
  });
});
