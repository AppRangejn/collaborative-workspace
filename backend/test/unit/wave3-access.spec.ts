import { describe, expect, it, vi } from 'vitest';
import { DocumentAccessLevel, PageMemberAccess, WorkspaceRole } from '../../src/generated/prisma/enums.js';
import type { CollabEvent } from '../../src/modules/collab-gateway/bus/collab-events.js';
import type { ResolvedDocumentAccess } from '../../src/modules/documents/access/document-access.service.js';
import {
  inheritAccess,
  resolveDocumentPermissions,
  resolveTreePermissions,
  type TreeAccessNode,
} from '../../src/modules/documents/access/permissions.js';
import type { TreeNodeDto } from '../../src/modules/documents/dto/document.dto.js';
import { DocumentsService, visibleTree } from '../../src/modules/documents/documents.service.js';
import { SharingService } from '../../src/modules/documents/sharing.service.js';
import { SearchService } from '../../src/modules/search-sync/search.service.js';

const permissions = (role: WorkspaceRole | null, memberCap: PageMemberAccess | null, shareLevel: DocumentAccessLevel | null = null) =>
  resolveDocumentPermissions({ workspaceRole: role, memberCap, shareLevel, linkLevel: null, deleted: false });

describe('page restrictions below the workspace role', () => {
  it('caps editors and viewers, never owners and admins', () => {
    expect(permissions(WorkspaceRole.EDITOR, PageMemberAccess.VIEW).level).toBe('VIEW');
    expect(permissions(WorkspaceRole.EDITOR, PageMemberAccess.COMMENT).level).toBe('COMMENT');
    expect(permissions(WorkspaceRole.VIEWER, PageMemberAccess.COMMENT).level).toBe('VIEW');
    expect(permissions(WorkspaceRole.EDITOR, PageMemberAccess.NONE).canView).toBe(false);
    expect(permissions(WorkspaceRole.OWNER, PageMemberAccess.NONE)).toMatchObject({ level: 'EDIT', canManage: true, canRestrict: true });
    expect(permissions(WorkspaceRole.ADMIN, PageMemberAccess.NONE)).toMatchObject({ level: 'EDIT', canManage: true, canRestrict: true });
  });

  it('only owners and admins may restrict', () => {
    expect(permissions(WorkspaceRole.EDITOR, null).canRestrict).toBe(false);
    expect(permissions(WorkspaceRole.VIEWER, null).canRestrict).toBe(false);
    expect(permissions(null, null, DocumentAccessLevel.EDIT).canRestrict).toBe(false);
  });

  it('a share opens a restricted page to the person it names', () => {
    expect(permissions(WorkspaceRole.EDITOR, PageMemberAccess.NONE, DocumentAccessLevel.EDIT)).toMatchObject({
      level: 'EDIT',
      canManage: true,
    });
    expect(permissions(null, PageMemberAccess.NONE, DocumentAccessLevel.COMMENT).level).toBe('COMMENT');
  });

  it('an editor restricted to view can neither edit nor share, move or delete the page', () => {
    expect(permissions(WorkspaceRole.EDITOR, PageMemberAccess.VIEW)).toMatchObject({ canEdit: false, canManage: false });
  });
});

describe('inheritance from ancestor pages', () => {
  it('restrictions accumulate and the strictest wins; shares grant the highest level', () => {
    expect(
      inheritAccess([
        { memberAccess: PageMemberAccess.COMMENT, shareLevel: DocumentAccessLevel.VIEW },
        { memberAccess: null, shareLevel: null },
        { memberAccess: PageMemberAccess.NONE, shareLevel: DocumentAccessLevel.EDIT },
      ]),
    ).toEqual({ memberCap: PageMemberAccess.NONE, shareLevel: DocumentAccessLevel.EDIT });
    expect(inheritAccess([{ memberAccess: null, shareLevel: null }])).toEqual({ memberCap: null, shareLevel: null });
  });

  const tree: TreeAccessNode[] = [
    { id: 'root', parentId: null, memberAccess: null },
    { id: 'private', parentId: 'root', memberAccess: PageMemberAccess.NONE },
    { id: 'private-child', parentId: 'private', memberAccess: null },
    { id: 'shared-grandchild', parentId: 'private-child', memberAccess: null },
    { id: 'readonly', parentId: 'root', memberAccess: PageMemberAccess.VIEW },
    { id: 'readonly-child', parentId: 'readonly', memberAccess: PageMemberAccess.COMMENT },
  ];

  it('resolves a whole tree with the same rule as a single page', () => {
    const resolved = resolveTreePermissions(tree, WorkspaceRole.EDITOR, new Map([['shared-grandchild', DocumentAccessLevel.COMMENT]]));
    expect(resolved.get('root')?.level).toBe('EDIT');
    expect(resolved.get('private')?.canView).toBe(false);
    expect(resolved.get('private-child')?.canView).toBe(false);
    expect(resolved.get('shared-grandchild')?.level).toBe('COMMENT');
    expect(resolved.get('readonly')?.level).toBe('VIEW');
    // A subpage cannot be more open than its parent: COMMENT under VIEW stays VIEW.
    expect(resolved.get('readonly-child')?.level).toBe('VIEW');
  });

  it('a share on a parent covers its subpages', () => {
    const resolved = resolveTreePermissions(tree, null, new Map([['private', DocumentAccessLevel.EDIT]]));
    expect(resolved.get('private-child')?.level).toBe('EDIT');
    expect(resolved.get('root')?.canView).toBe(false);
  });

  it('handles very deep trees without recursion', () => {
    const deep: TreeAccessNode[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `n${i}`,
      parentId: i === 0 ? null : `n${i - 1}`,
      memberAccess: i === 0 ? PageMemberAccess.VIEW : null,
    }));
    expect(resolveTreePermissions(deep.reverse(), WorkspaceRole.EDITOR, new Map()).get('n19999')?.level).toBe('VIEW');
  });
});

describe('the tree a member sees', () => {
  const node = (id: string, parentId: string | null): TreeNodeDto => ({
    id,
    parentId,
    title: id,
    icon: null,
    position: 1,
    isPublished: false,
    memberAccess: null,
    updatedAt: '2026-12-15T00:00:00.000Z',
  });

  it('hides pages that cannot be viewed and attaches visible ones to the nearest visible ancestor', () => {
    const nodes = [node('root', null), node('hidden', 'root'), node('shared', 'hidden'), node('top-hidden', null), node('orphan', 'top-hidden')];
    const view = new Map(
      ['root', 'shared', 'orphan'].map((id) => [id, resolveDocumentPermissions({ workspaceRole: WorkspaceRole.VIEWER, shareLevel: null, linkLevel: null, deleted: false })]),
    );
    expect(visibleTree(nodes, view).map((n) => [n.id, n.parentId])).toEqual([
      ['root', null],
      ['shared', 'root'],
      ['orphan', null],
    ]);
  });
});

function resolved(overrides: Partial<ResolvedDocumentAccess>): ResolvedDocumentAccess {
  return {
    documentId: 'doc',
    workspaceId: 'ws-1',
    deleted: false,
    workspaceRole: WorkspaceRole.EDITOR,
    memberAccess: null,
    inheritedMemberAccess: null,
    permissions: permissions(WorkspaceRole.EDITOR, null),
    linkExpiresAt: null,
    ...overrides,
  };
}

describe('moving pages respects restrictions', () => {
  function setup(page: ResolvedDocumentAccess, target: ResolvedDocumentAccess | null) {
    const published: CollabEvent[] = [];
    const access = {
      require: vi.fn(({ documentId }: { documentId: string }) => Promise.resolve(documentId === 'page' ? page : target)),
      subtreeIds: vi.fn(() => Promise.resolve(['page', 'page-child'])),
      depthOf: vi.fn(() => Promise.resolve(1)),
      subtreeHeight: vi.fn(() => Promise.resolve(1)),
    };
    const tx = {
      $executeRaw: vi.fn(() => Promise.resolve(0)),
      document: {
        findFirst: vi.fn(() => Promise.resolve({ id: 'target' })),
        findMany: vi.fn(() => Promise.resolve([])),
        update: vi.fn(() => Promise.resolve({})),
      },
    };
    const service = new DocumentsService(
      { $transaction: (fn: (client: typeof tx) => unknown) => fn(tx) } as never,
      access as never,
      { requireMember: () => Promise.resolve() } as never,
      {} as never,
      { invalidateTree: () => Promise.resolve() } as never,
      { publish: (event: CollabEvent) => Promise.resolve(void published.push(event)) } as never,
      {} as never,
      {} as never,
    );
    vi.spyOn(service, 'tree').mockResolvedValue([]);
    return { service, access, published, tx };
  }

  it('an editor cannot move a page out of a restricted parent', async () => {
    const page = resolved({ documentId: 'page', inheritedMemberAccess: PageMemberAccess.NONE, permissions: permissions(WorkspaceRole.EDITOR, PageMemberAccess.NONE, DocumentAccessLevel.EDIT) });
    const { service, tx } = setup(page, null);
    await expect(service.move('editor', 'page', { parentId: null })).rejects.toMatchObject({ status: 403 });
    expect(tx.document.update).not.toHaveBeenCalled();
  });

  it('an editor may move a page under an equally or more restricted parent', async () => {
    const page = resolved({ documentId: 'page', inheritedMemberAccess: PageMemberAccess.VIEW });
    const target = resolved({ documentId: 'target', inheritedMemberAccess: PageMemberAccess.NONE });
    const { service, published } = setup(page, target);
    await service.move('editor', 'page', { parentId: 'target' });
    expect(published).toContainEqual({ type: 'access-changed', documentIds: ['page', 'page-child'] });
  });

  it('owners and admins may move restricted pages anywhere', async () => {
    const page = resolved({
      documentId: 'page',
      workspaceRole: WorkspaceRole.ADMIN,
      inheritedMemberAccess: PageMemberAccess.NONE,
      permissions: permissions(WorkspaceRole.ADMIN, PageMemberAccess.NONE),
    });
    const { service, tx } = setup(page, null);
    await service.move('admin', 'page', { parentId: null });
    expect(tx.document.update).toHaveBeenCalled();
  });

  it('the target parent must be editable', async () => {
    const page = resolved({ documentId: 'page' });
    const { service, access } = setup(page, resolved({ documentId: 'target' }));
    await service.move('editor', 'page', { parentId: 'target' });
    expect(access.require).toHaveBeenCalledWith({ userId: 'editor', documentId: 'target' }, 'edit');
  });
});

describe('restricting a page', () => {
  it('requires the restrict capability and re-checks open sessions on the whole subtree', async () => {
    const published: CollabEvent[] = [];
    const access = {
      require: vi.fn(() => Promise.resolve(resolved({ memberAccess: PageMemberAccess.NONE, inheritedMemberAccess: PageMemberAccess.NONE }))),
      subtreeIds: vi.fn(() => Promise.resolve(['doc', 'child'])),
    };
    const update = vi.fn(() => Promise.resolve({ id: 'doc' }));
    const notifier = { invalidateTree: vi.fn(() => Promise.resolve()) };
    const service = new SharingService(
      { document: { update } } as never,
      access as never,
      { publish: (event: CollabEvent) => Promise.resolve(void published.push(event)) } as never,
      {} as never,
      notifier as never,
      {} as never,
      {} as never,
    );

    const result = await service.setMemberAccess('admin', 'doc', { memberAccess: PageMemberAccess.NONE });

    expect(access.require).toHaveBeenNthCalledWith(1, { userId: 'admin', documentId: 'doc' }, 'restrict');
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ data: { memberAccess: PageMemberAccess.NONE } }));
    expect(published).toEqual([{ type: 'access-changed', documentIds: ['doc', 'child'] }]);
    expect(notifier.invalidateTree).toHaveBeenCalledWith('ws-1');
    expect(result).toEqual({ memberAccess: PageMemberAccess.NONE, inheritedMemberAccess: PageMemberAccess.NONE });
  });
});

describe('search uses the same resolver', () => {
  function search(view: { workspaceRole: WorkspaceRole | null; seesEverything: boolean; visible: string[] }) {
    const queryRaw = vi.fn((..._args: unknown[]) => Promise.resolve([]));
    const access = {
      workspacePermissions: vi.fn(() =>
        Promise.resolve({
          workspaceRole: view.workspaceRole,
          seesEverything: view.seesEverything,
          permissions: new Map(view.visible.map((id) => [id, permissions(WorkspaceRole.VIEWER, null)])),
        }),
      ),
    };
    const sql = () => {
      const [strings, ...values] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      return { text: strings.join('?'), values: JSON.stringify(values) };
    };
    return { service: new SearchService({ $queryRaw: queryRaw } as never, access as never), queryRaw, sql };
  }

  it('someone without membership or shares in the workspace gets 404', async () => {
    const { service } = search({ workspaceRole: null, seesEverything: false, visible: [] });
    await expect(service.search('stranger', 'ws-1', { q: 'plan' } as never)).rejects.toMatchObject({ status: 404 });
  });

  it('a member who sees everything is not filtered by id', async () => {
    const { service, sql } = search({ workspaceRole: WorkspaceRole.EDITOR, seesEverything: true, visible: ['a', 'b'] });
    await service.search('editor', 'ws-1', { q: 'документи' } as never);
    expect(sql().values).not.toContain('"a"');
  });

  it('restricted pages are filtered out with the resolved ids, and long words also match by trigram', async () => {
    const { service, sql } = search({ workspaceRole: WorkspaceRole.EDITOR, seesEverything: false, visible: ['a'] });
    await service.search('editor', 'ws-1', { q: 'документи' } as never);
    const { values } = sql();
    expect(values).toContain('["a"]');
    expect(values).toContain('"документи"');
  });

  it('a member who can view nothing gets no results without querying', async () => {
    const { service, queryRaw } = search({ workspaceRole: WorkspaceRole.VIEWER, seesEverything: false, visible: [] });
    expect(await service.search('viewer', 'ws-1', { q: 'plan' } as never)).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
