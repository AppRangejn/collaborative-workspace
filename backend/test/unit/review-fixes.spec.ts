import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { COLLAB_SESSION_IDLE_MS, WS_CLOSE, YDOC_FIELDS } from '../../src/constants/index.js';
import { DocumentAccessLevel, PageMemberAccess, SnapshotStateEncoding, WorkspaceRole } from '../../src/generated/prisma/enums.js';
import type { CollabEvent } from '../../src/modules/collab-gateway/bus/collab-events.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { encodeSnapshotState } from '../../src/modules/collab-gateway/persistence/snapshot-codec.js';
import { DocumentAccessService } from '../../src/modules/documents/access/document-access.service.js';
import { AttachmentsCleanupService } from '../../src/modules/documents/attachments-cleanup.service.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';
import { SharingService } from '../../src/modules/documents/sharing.service.js';
import { SearchService } from '../../src/modules/search-sync/search.service.js';

describe('restoring a page whose parent stays in the trash', () => {
  function setup(inherited: { memberCap: PageMemberAccess | null; shares: Map<string, DocumentAccessLevel> }, own: PageMemberAccess | null = null) {
    const published: CollabEvent[] = [];
    const deletedAt = new Date('2026-12-01T00:00:00Z');
    const shares = [{ userId: 'editor', level: DocumentAccessLevel.VIEW }];
    const tx = {
      $executeRaw: vi.fn(() => Promise.resolve(0)),
      document: {
        findUniqueOrThrow: vi.fn(() => Promise.resolve({ parentId: 'hr', deletedAt, memberAccess: own })),
        count: vi.fn(() => Promise.resolve(0)),
        findMany: vi.fn(() => Promise.resolve([{ id: 'salaries' }, { id: 'salaries-child' }])),
        updateMany: vi.fn(() => Promise.resolve({ count: 2 })),
        update: vi.fn(() => Promise.resolve({})),
      },
      documentShare: {
        findMany: vi.fn(() => Promise.resolve(shares)),
        createMany: vi.fn(() => Promise.resolve({ count: 1 })),
        update: vi.fn(() => Promise.resolve({})),
      },
    };
    const access = {
      require: vi.fn(() => Promise.resolve({ workspaceId: 'ws-1', deleted: true })),
      subtreeIds: vi.fn(() => Promise.resolve(['salaries', 'salaries-child'])),
      inheritedFrom: vi.fn(() => Promise.resolve(inherited)),
    };
    const service = new DocumentsService(
      {
        $transaction: (fn: (client: typeof tx) => unknown) => fn(tx),
        documentPublication: { findMany: () => Promise.resolve([]) },
      } as never,
      access as never,
      {} as never,
      { lockPlan: () => Promise.resolve(), assertCanCreateDocument: () => Promise.resolve() } as never,
      { invalidateTree: () => Promise.resolve(), enqueueIndex: () => Promise.resolve() } as never,
      { publish: (event: CollabEvent) => Promise.resolve(void published.push(event)) } as never,
      {} as never,
      {} as never,
    );
    vi.spyOn(service, 'get').mockResolvedValue({} as never);
    return { service, tx, access, published };
  }

  it('keeps the restriction inherited from the deleted parent instead of opening the page to every member', async () => {
    const { service, tx, access, published } = setup({ memberCap: PageMemberAccess.NONE, shares: new Map() });
    await service.restore('editor', 'salaries');

    expect(access.inheritedFrom).toHaveBeenCalledWith('hr', tx);
    expect(tx.document.update).toHaveBeenCalledWith({
      where: { id: 'salaries' },
      data: { parentId: null, memberAccess: PageMemberAccess.NONE },
    });
    expect(published).toContainEqual({ type: 'access-changed', documentIds: ['salaries', 'salaries-child'] });
  });

  it('the stricter of the own and the inherited restriction wins', async () => {
    const { service, tx } = setup({ memberCap: PageMemberAccess.COMMENT, shares: new Map() }, PageMemberAccess.VIEW);
    await service.restore('editor', 'salaries');
    expect(tx.document.update).toHaveBeenCalledWith(expect.objectContaining({ data: { parentId: null, memberAccess: PageMemberAccess.VIEW } }));
  });

  it('copies inherited shares, so the people the parent was shared with (the restorer too) keep their access', async () => {
    const inheritedShares = new Map([
      ['editor', DocumentAccessLevel.EDIT],
      ['guest', DocumentAccessLevel.COMMENT],
    ]);
    const { service, tx } = setup({ memberCap: PageMemberAccess.NONE, shares: inheritedShares });
    await service.restore('editor', 'salaries');

    expect(tx.documentShare.createMany).toHaveBeenCalledWith({
      data: [{ documentId: 'salaries', userId: 'guest', level: DocumentAccessLevel.COMMENT }],
    });
    // The restorer's own VIEW share is raised to the EDIT it had through the parent, never lowered.
    expect(tx.documentShare.update).toHaveBeenCalledWith({
      where: { documentId_userId: { documentId: 'salaries', userId: 'editor' } },
      data: { level: DocumentAccessLevel.EDIT },
    });
  });
});

describe('mention candidates', () => {
  function setup(directCanView: boolean) {
    const access = {
      require: vi.fn(() => Promise.resolve({ workspaceId: 'ws-1' })),
      resolve: vi.fn(() => Promise.resolve({ permissions: { canView: directCanView } })),
      viewersAmong: vi.fn(() => Promise.resolve(new Set(['member-2']))),
    };
    const prisma = {
      workspaceMember: { findMany: vi.fn(() => Promise.resolve([{ userId: 'member-2' }])) },
      documentShare: { findMany: vi.fn(() => Promise.resolve([])) },
      user: { findMany: vi.fn(() => Promise.resolve([{ id: 'member-2', name: 'Member' }])) },
    };
    const service = new SharingService(prisma as never, access as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { service, access, prisma };
  }

  it('someone who can open the page only through a share link gets no list of the workspace members', async () => {
    const { service, access, prisma } = setup(false);
    expect(await service.mentionCandidates('outsider', 'doc', 'link-token')).toEqual([]);
    expect(access.require).toHaveBeenCalledWith({ userId: 'outsider', documentId: 'doc', shareToken: 'link-token' }, 'view');
    expect(access.resolve).toHaveBeenCalledWith({ userId: 'outsider', documentId: 'doc' });
    expect(prisma.workspaceMember.findMany).not.toHaveBeenCalled();
  });

  it('a member who also passes a link still gets the candidates', async () => {
    const { service } = setup(true);
    expect(await service.mentionCandidates('member-1', 'doc', 'link-token')).toEqual([{ id: 'member-2', name: 'Member' }]);
  });

  it('without a link the usual access check is enough', async () => {
    const { service, access } = setup(true);
    await service.mentionCandidates('member-1', 'doc');
    expect(access.resolve).not.toHaveBeenCalled();
  });
});

describe('storage cleanup reads compressed snapshots', () => {
  it('finds images referenced only by a zstd snapshot, so they are not deleted', async () => {
    const doc = new Y.Doc();
    const image = new Y.XmlElement('image');
    image.setAttribute('attachmentId', '0193f1a2-7b3c-7d4e-8f90-123456789abc');
    image.setAttribute('src', '/files/att-1');
    doc.getXmlFragment(YDOC_FIELDS.CONTENT).insert(0, [image]);
    const zstd = await encodeSnapshotState(Y.encodeStateAsUpdate(doc));
    expect(zstd.stateEncoding).toBe(SnapshotStateEncoding.ZSTD);

    const prisma = { documentSnapshot: { findMany: vi.fn(() => Promise.resolve([zstd])) } };
    const service = new AttachmentsCleanupService(prisma as never, {} as never, {} as never);
    const refs = await (service as unknown as { snapshotReferences(id: string): Promise<Set<string>> }).snapshotReferences('doc-1');

    expect(prisma.documentSnapshot.findMany).toHaveBeenCalledWith({
      where: { documentId: 'doc-1' },
      select: { state: true, stateEncoding: true },
    });
    expect(refs.has('0193f1a2-7b3c-7d4e-8f90-123456789abc')).toBe(true);
  });
});

describe('a join refused during a restore', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
  afterEach(() => vi.useRealTimers());

  it('closes the session it loaded for nothing once the idle timeout passes', async () => {
    const metric = () => ({ inc: () => undefined, dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });
    const markLive = vi.fn(() => Promise.resolve());
    const bus = {
      instanceId: 'a',
      on: () => undefined,
      publish: () => Promise.resolve(),
      markLive,
      isRestoreLocked: () => Promise.resolve(true),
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
    const socket = { readyState: 1, OPEN: 1, close: vi.fn(), on: vi.fn(), off: vi.fn(), send: vi.fn() };
    await service.join('doc-1', 'ws-1', { socket, userId: 'u', displayName: 'u', canEdit: true, awarenessIds: new Set<number>() } as never);

    expect(socket.close).toHaveBeenCalledWith(WS_CLOSE.RESTORING, expect.any(String));
    expect(service.sessionCount).toBe(1);
    await vi.advanceTimersByTimeAsync(COLLAB_SESSION_IDLE_MS + 1);
    expect(service.sessionCount).toBe(0);
  });
});

describe('search permissions fast path', () => {
  function setup(role: WorkspaceRole | null, restrictedPages: number) {
    const prisma = {
      workspaceMember: { findUnique: vi.fn(() => Promise.resolve(role ? { role } : null)) },
      document: {
        count: vi.fn(() => Promise.resolve(restrictedPages)),
        findMany: vi.fn(() => Promise.resolve([{ id: 'p1', parentId: null, memberAccess: restrictedPages ? PageMemberAccess.NONE : null }])),
      },
      documentShare: { findMany: vi.fn(() => Promise.resolve([])) },
    };
    return { service: new DocumentAccessService(prisma as never), prisma };
  }

  it('a member of a workspace without restricted pages does not load the whole tree', async () => {
    const { service, prisma } = setup(WorkspaceRole.VIEWER, 0);
    const result = await service.workspacePermissions('viewer', 'ws-1');
    expect(result).toMatchObject({ workspaceRole: WorkspaceRole.VIEWER, seesEverything: true });
    expect(prisma.document.count).toHaveBeenCalledWith({ where: { workspaceId: 'ws-1', memberAccess: { not: null } } });
    expect(prisma.document.findMany).not.toHaveBeenCalled();
  });

  it('owners and admins skip even the count', async () => {
    const { service, prisma } = setup(WorkspaceRole.ADMIN, 3);
    expect(await service.workspacePermissions('admin', 'ws-1')).toMatchObject({ seesEverything: true });
    expect(prisma.document.count).not.toHaveBeenCalled();
    expect(prisma.document.findMany).not.toHaveBeenCalled();
  });

  it('with restricted pages the tree is resolved as before', async () => {
    const { service, prisma } = setup(WorkspaceRole.VIEWER, 1);
    const result = await service.workspacePermissions('viewer', 'ws-1');
    expect(result.seesEverything).toBe(false);
    expect(result.permissions.get('p1')?.canView).toBe(false);
    expect(prisma.document.findMany).toHaveBeenCalled();
  });

  it('the cached tree passed by the caller is used without the fast path', async () => {
    const { service, prisma } = setup(WorkspaceRole.VIEWER, 0);
    const result = await service.workspacePermissions('viewer', 'ws-1', [{ id: 'p1', parentId: null, memberAccess: null }]);
    expect(result.permissions.get('p1')?.canView).toBe(true);
    expect(prisma.document.count).not.toHaveBeenCalled();
  });
});

describe('search with the fast path', () => {
  it('a member who sees everything gets results although no per-page permissions were resolved', async () => {
    const queryRaw = vi.fn(() => Promise.resolve([]));
    const access = {
      workspacePermissions: vi.fn(() => Promise.resolve({ workspaceRole: WorkspaceRole.VIEWER, seesEverything: true, permissions: new Map() })),
    };
    const service = new SearchService({ $queryRaw: queryRaw } as never, access as never);
    await service.search('viewer', 'ws-1', { q: 'plan' } as never);
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });
});
