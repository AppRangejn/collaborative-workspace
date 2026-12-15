import { Injectable } from '@nestjs/common';
import { ForbiddenAppException, NotFoundAppException } from '../../../common/exceptions/index.js';
import { sha256Hex } from '../../../common/utils/crypto.util.js';
import { MAX_PAGE_DEPTH } from '../../../constants/index.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { DocumentAccessLevel, PageMemberAccess, WorkspaceRole } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import {
  type AccessLevel,
  DocumentCapability,
  DocumentPermissions,
  hasCapability,
  inheritAccess,
  isUnrestrictedRole,
  maxLevel,
  resolveDocumentPermissions,
  resolveTreePermissions,
  type TreeAccessNode,
} from './permissions.js';

export interface ResolvedDocumentAccess {
  documentId: string;
  workspaceId: string;
  deleted: boolean;
  workspaceRole: WorkspaceRole | null;
  /** The restriction set on this page itself. */
  memberAccess: PageMemberAccess | null;
  /** The strictest restriction on this page or any ancestor (what actually applies). */
  inheritedMemberAccess: PageMemberAccess | null;
  permissions: DocumentPermissions;
  linkExpiresAt: Date | null;
}

export interface AccessRequest {
  userId: string;
  documentId: string;
  shareToken?: string;
}

/**
 * Bound of the recursive tree queries, which only protects them from a corrupted tree (a parent cycle). Create and
 * move keep real trees within MAX_PAGE_DEPTH, well below this bound, so an ancestor walk always reaches the root.
 */
const MAX_TREE_DEPTH = 256;

if (MAX_PAGE_DEPTH >= MAX_TREE_DEPTH) throw new Error('MAX_PAGE_DEPTH must stay below the recursive query bound');

interface ChainRow {
  id: string;
  workspace_id: string;
  deleted_at: Date | null;
  member_access: PageMemberAccess | null;
  share_level: DocumentAccessLevel | null;
}

/** Permissions of one user on every page of a workspace (see `DocumentAccessService.workspacePermissions`). */
export interface WorkspacePermissions {
  workspaceRole: WorkspaceRole | null;
  /** True when nothing in the workspace is hidden from this user, so callers can skip filtering. */
  seesEverything: boolean;
  /**
   * Per-page permissions. Empty when `seesEverything` is true and no `nodes` were passed: the tree was not read at
   * all (the search fast path), so callers must check `seesEverything` before looking pages up here.
   */
  permissions: Map<string, DocumentPermissions>;
}

/**
 * The single source of document permissions. Every entry point (REST, the collab WebSocket, tree, search, trash,
 * mentions, move) goes through it, so restrictions and shares inherited from ancestor pages apply everywhere.
 */
@Injectable()
export class DocumentAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(request: AccessRequest, options: { includeDeleted?: boolean } = {}): Promise<ResolvedDocumentAccess | null> {
    const chain = await this.chain(request.documentId, request.userId);
    const document = chain[0];
    if (!document) return null;

    const [membership, link] = await Promise.all([
      this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: document.workspace_id, userId: request.userId } },
        select: { role: true },
      }),
      this.resolveLink(
        chain.map((entry) => entry.id),
        request.shareToken,
      ),
    ]);

    const deleted = document.deleted_at !== null;
    const workspaceRole = membership?.role ?? null;
    const inherited = inheritAccess(chain.map((entry) => ({ memberAccess: entry.member_access, shareLevel: entry.share_level })));
    const permissions = resolveDocumentPermissions({
      workspaceRole,
      shareLevel: inherited.shareLevel,
      linkLevel: link?.level ?? null,
      memberCap: inherited.memberCap,
      deleted: deleted && !options.includeDeleted,
    });

    return {
      documentId: document.id,
      workspaceId: document.workspace_id,
      deleted,
      workspaceRole,
      memberAccess: document.member_access,
      inheritedMemberAccess: inherited.memberCap,
      permissions,
      linkExpiresAt: link?.expiresAt ?? null,
    };
  }

  async viewersAmong(documentId: string, userIds: string[]): Promise<Set<string>> {
    const permissions = await this.permissionsAmong(documentId, userIds);
    return new Set([...permissions].filter(([, granted]) => granted.canView).map(([userId]) => userId));
  }

  /** Permissions of many users on one page with three queries, whatever the number of users. */
  async permissionsAmong(documentId: string, userIds: string[]): Promise<Map<string, DocumentPermissions>> {
    const candidates = [...new Set(userIds)];
    if (candidates.length === 0) return new Map();
    const chain = await this.chain(documentId, null);
    const document = chain[0];
    if (!document || document.deleted_at) return new Map();
    const chainIds = chain.map((entry) => entry.id);

    const [members, shares] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId: document.workspace_id, userId: { in: candidates } },
        select: { userId: true, role: true },
      }),
      this.prisma.documentShare.findMany({
        where: { documentId: { in: chainIds }, userId: { in: candidates } },
        select: { userId: true, level: true },
      }),
    ]);
    const roles = new Map(members.map((member) => [member.userId, member.role]));
    const levels = new Map<string, AccessLevel>();
    for (const share of shares) levels.set(share.userId, maxLevel(levels.get(share.userId), share.level));
    const { memberCap } = inheritAccess(chain.map((entry) => ({ memberAccess: entry.member_access, shareLevel: null })));
    return new Map(
      candidates.map((userId) => {
        const shareLevel = levels.get(userId);
        return [
          userId,
          resolveDocumentPermissions({
            workspaceRole: roles.get(userId) ?? null,
            shareLevel: shareLevel && shareLevel !== 'NONE' ? shareLevel : null,
            linkLevel: null,
            memberCap,
            deleted: false,
          }),
        ];
      }),
    );
  }

  /**
   * Permissions of one user on every page of a workspace. Pass `nodes` when the caller already has the tree
   * (the cached document tree); otherwise the live, non-deleted pages are read, unless the user sees everything
   * anyway (OWNER/ADMIN, or a member of a workspace without any restricted page), see `permissions`.
   */
  async workspacePermissions(userId: string, workspaceId: string, nodes?: readonly TreeAccessNode[]): Promise<WorkspacePermissions> {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (!nodes && membership) {
      // Fast path for search on every keystroke: no full scan of the workspace's pages when nothing can be hidden.
      // The count uses the partial index on restricted pages (deleted ones included, which only errs on the safe side).
      const unrestricted =
        isUnrestrictedRole(membership.role) ||
        (await this.prisma.document.count({ where: { workspaceId, memberAccess: { not: null } } })) === 0;
      if (unrestricted) return { workspaceRole: membership.role, seesEverything: true, permissions: new Map() };
    }
    const [shares, pages] = await Promise.all([
      this.prisma.documentShare.findMany({
        where: { userId, document: { workspaceId } },
        select: { documentId: true, level: true },
      }),
      nodes ??
        this.prisma.document.findMany({
          where: { workspaceId, deletedAt: null },
          select: { id: true, parentId: true, memberAccess: true },
        }),
    ]);
    const workspaceRole = membership?.role ?? null;
    const permissions = resolveTreePermissions(pages, workspaceRole, new Map(shares.map((share) => [share.documentId, share.level])));
    const seesEverything =
      workspaceRole !== null && (isUnrestrictedRole(workspaceRole) || pages.every((page) => page.memberAccess === null));
    return { workspaceRole, seesEverything, permissions };
  }

  async require(
    request: AccessRequest,
    capability: DocumentCapability,
    options: { includeDeleted?: boolean } = {},
  ): Promise<ResolvedDocumentAccess> {
    const access = await this.resolve(request, options);
    if (!access || !access.permissions.canView) throw new NotFoundAppException('Document');
    if (!hasCapability(access.permissions, capability)) throw new ForbiddenAppException();
    return access;
  }

  /** The page and every page below it (deleted ones included). */
  async subtreeIds(rootId: string, client: Pick<PrismaService, '$queryRaw'> = this.prisma): Promise<string[]> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE subtree AS (
        SELECT id, 0 AS depth FROM documents WHERE id = ${rootId}::uuid
        UNION ALL
        SELECT d.id, s.depth + 1 FROM documents d JOIN subtree s ON d.parent_id = s.id
        WHERE s.depth < ${MAX_TREE_DEPTH}
      )
      SELECT id FROM subtree`;
    return rows.map((row) => row.id);
  }

  /** Level of a page in its tree: 1 for a root page. Deleted ancestors count, as they still hold the page. */
  async depthOf(documentId: string, client: Pick<PrismaService, '$queryRaw'> = this.prisma): Promise<number> {
    const rows = await client.$queryRaw<{ depth: number | null }[]>`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, 1 AS depth FROM documents WHERE id = ${documentId}::uuid
        UNION ALL
        SELECT d.id, d.parent_id, c.depth + 1 FROM documents d JOIN chain c ON d.id = c.parent_id
        WHERE c.depth <= ${MAX_TREE_DEPTH}
      )
      SELECT max(depth)::int AS depth FROM chain`;
    return rows[0]?.depth ?? 0;
  }

  /**
   * Levels below a page: 0 for a page without subpages. Deleted subpages count, because restoring them brings them
   * back at the same place.
   */
  async subtreeHeight(rootId: string, client: Pick<PrismaService, '$queryRaw'> = this.prisma): Promise<number> {
    const rows = await client.$queryRaw<{ height: number | null }[]>`
      WITH RECURSIVE subtree AS (
        SELECT id, 0 AS level FROM documents WHERE id = ${rootId}::uuid
        UNION ALL
        SELECT d.id, s.level + 1 FROM documents d JOIN subtree s ON d.parent_id = s.id
        WHERE s.level <= ${MAX_TREE_DEPTH}
      )
      SELECT max(level)::int AS height FROM subtree`;
    return rows[0]?.height ?? 0;
  }

  /**
   * What a page inherits from `ancestorId` and everything above it, deleted pages included: the strictest member
   * restriction and, per user, the highest direct share. Used when a page is detached from its ancestors (restored
   * while its parent stays in the trash), so it can keep exactly the access it had.
   */
  async inheritedFrom(
    ancestorId: string,
    client: Pick<PrismaService, '$queryRaw'> = this.prisma,
  ): Promise<{ memberCap: PageMemberAccess | null; shares: Map<string, DocumentAccessLevel> }> {
    const rows = await client.$queryRaw<{ member_access: PageMemberAccess | null; user_id: string | null; level: DocumentAccessLevel | null }[]>`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, member_access, 0 AS depth FROM documents WHERE id = ${ancestorId}::uuid
        UNION ALL
        SELECT d.id, d.parent_id, d.member_access, c.depth + 1
        FROM documents d JOIN chain c ON d.id = c.parent_id
        WHERE c.depth < ${MAX_TREE_DEPTH}
      )
      SELECT c.member_access, s.user_id, s.level
      FROM chain c LEFT JOIN document_shares s ON s.document_id = c.id`;
    const { memberCap } = inheritAccess(rows.map((row) => ({ memberAccess: row.member_access, shareLevel: null })));
    const shares = new Map<string, DocumentAccessLevel>();
    for (const row of rows) {
      if (!row.user_id || !row.level) continue;
      const level = maxLevel(shares.get(row.user_id), row.level);
      if (level !== 'NONE') shares.set(row.user_id, level);
    }
    return { memberCap, shares };
  }

  /** The page followed by its ancestors up to the root, with the user's direct share on each of them. */
  private chain(documentId: string, userId: string | null): Promise<ChainRow[]> {
    const share = userId
      ? Prisma.sql`(SELECT s.level FROM document_shares s WHERE s.document_id = c.id AND s.user_id = ${userId}::uuid)`
      : Prisma.sql`NULL`;
    return this.prisma.$queryRaw<ChainRow[]>`
      WITH RECURSIVE chain AS (
        SELECT id, parent_id, workspace_id, deleted_at, member_access, 0 AS depth
        FROM documents WHERE id = ${documentId}::uuid
        UNION ALL
        SELECT d.id, d.parent_id, d.workspace_id, d.deleted_at, d.member_access, c.depth + 1
        FROM documents d JOIN chain c ON d.id = c.parent_id
        WHERE c.depth < ${MAX_TREE_DEPTH}
      )
      SELECT c.id, c.workspace_id, c.deleted_at, c.member_access, ${share} AS share_level
      FROM chain c
      ORDER BY c.depth`;
  }

  /** A share link opens its page and every page below it. */
  private async resolveLink(
    chainIds: string[],
    token: string | undefined,
  ): Promise<{ level: DocumentAccessLevel; expiresAt: Date | null } | null> {
    if (!token) return null;
    const link = await this.prisma.documentShareLink.findUnique({
      where: { tokenHash: sha256Hex(token) },
      select: { documentId: true, level: true, revokedAt: true, expiresAt: true },
    });
    if (!link || !chainIds.includes(link.documentId) || link.revokedAt) return null;
    if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) return null;
    return { level: link.level, expiresAt: link.expiresAt };
  }
}
