import { DocumentAccessLevel, PageMemberAccess, WorkspaceRole } from '../../../generated/prisma/enums.js';

export type AccessLevel = 'NONE' | DocumentAccessLevel;

export interface DocumentPermissions {
  level: AccessLevel;
  canView: boolean;
  canComment: boolean;
  canEdit: boolean;
  canManage: boolean;
  /** Only workspace OWNER and ADMIN may restrict a page below the members' roles. */
  canRestrict: boolean;
}

/**
 * Inputs of the one permission rule used by every entry point (REST, WebSocket, tree, search, mentions, move).
 * `shareLevel`, `linkLevel` and `memberCap` are already inherited along the page's ancestors; see `inheritAccess`.
 */
export interface PermissionInput {
  workspaceRole: WorkspaceRole | null;
  shareLevel: DocumentAccessLevel | null;
  linkLevel: DocumentAccessLevel | null;
  /** The strictest restriction on the page or any ancestor; null when there is none. */
  memberCap?: PageMemberAccess | null;
  deleted: boolean;
}

export type DocumentCapability = 'view' | 'comment' | 'edit' | 'manage' | 'restrict';

const LEVEL_RANK: Readonly<Record<AccessLevel, number>> = { NONE: 0, VIEW: 1, COMMENT: 2, EDIT: 3 };

const ROLE_LEVEL: Readonly<Record<WorkspaceRole, DocumentAccessLevel>> = {
  OWNER: DocumentAccessLevel.EDIT,
  ADMIN: DocumentAccessLevel.EDIT,
  EDITOR: DocumentAccessLevel.EDIT,
  VIEWER: DocumentAccessLevel.VIEW,
};

const MANAGING_ROLES: ReadonlySet<WorkspaceRole> = new Set([
  WorkspaceRole.OWNER,
  WorkspaceRole.ADMIN,
  WorkspaceRole.EDITOR,
]);

/** Roles that are never restricted and are the only ones allowed to restrict. */
const UNRESTRICTED_ROLES: ReadonlySet<WorkspaceRole> = new Set([WorkspaceRole.OWNER, WorkspaceRole.ADMIN]);

export const isUnrestrictedRole = (role: WorkspaceRole | null | undefined): boolean =>
  role !== null && role !== undefined && UNRESTRICTED_ROLES.has(role);

const CAP_RANK: Readonly<Record<PageMemberAccess, number>> = { NONE: 0, VIEW: 1, COMMENT: 2 };

export const NO_PERMISSIONS: DocumentPermissions = {
  level: 'NONE',
  canView: false,
  canComment: false,
  canEdit: false,
  canManage: false,
  canRestrict: false,
};

export function maxLevel(...levels: (AccessLevel | null | undefined)[]): AccessLevel {
  return levels.reduce<AccessLevel>(
    (best, level) => (level && LEVEL_RANK[level] > LEVEL_RANK[best] ? level : best),
    'NONE',
  );
}

/** The stricter of two restrictions (null = no restriction). */
export function stricterCap(a: PageMemberAccess | null, b: PageMemberAccess | null): PageMemberAccess | null {
  if (a === null) return b;
  if (b === null) return a;
  return CAP_RANK[a] <= CAP_RANK[b] ? a : b;
}

/** What a member gets from the role on a page with the given restriction. */
export function cappedRoleLevel(role: WorkspaceRole | null, cap: PageMemberAccess | null): AccessLevel {
  if (!role) return 'NONE';
  const level = ROLE_LEVEL[role];
  if (cap === null || isUnrestrictedRole(role)) return level;
  return LEVEL_RANK[level] <= CAP_RANK[cap] ? level : cap;
}

export interface AccessChainEntry {
  memberAccess: PageMemberAccess | null;
  shareLevel: DocumentAccessLevel | null;
}

/**
 * Inheritance along a page and its ancestors (any order): restrictions only accumulate (the strictest wins, so a
 * subpage can never be more open to members than its parent), while shares are granted on a page and everything
 * below it (the highest wins). A share therefore opens a restricted page to the people it names.
 */
export function inheritAccess(chain: readonly AccessChainEntry[]): { memberCap: PageMemberAccess | null; shareLevel: DocumentAccessLevel | null } {
  let memberCap: PageMemberAccess | null = null;
  let share: AccessLevel = 'NONE';
  for (const entry of chain) {
    memberCap = stricterCap(memberCap, entry.memberAccess);
    share = maxLevel(share, entry.shareLevel);
  }
  return { memberCap, shareLevel: share === 'NONE' ? null : share };
}

export function resolveDocumentPermissions(input: PermissionInput): DocumentPermissions {
  if (input.deleted) return NO_PERMISSIONS;

  const level = maxLevel(cappedRoleLevel(input.workspaceRole, input.memberCap ?? null), input.shareLevel, input.linkLevel);
  const rank = LEVEL_RANK[level];
  const unrestricted = isUnrestrictedRole(input.workspaceRole);

  return {
    level,
    canView: rank >= LEVEL_RANK.VIEW,
    canComment: rank >= LEVEL_RANK.COMMENT,
    canEdit: rank >= LEVEL_RANK.EDIT,
    // Sharing, moving and deleting stay with members who manage pages by role, but only where they can edit:
    // an editor restricted to "view" on a page cannot share it further or move it out of the restriction.
    canManage:
      input.workspaceRole !== null && MANAGING_ROLES.has(input.workspaceRole) && (unrestricted || rank >= LEVEL_RANK.EDIT),
    canRestrict: unrestricted,
  };
}

export interface TreeAccessNode {
  id: string;
  parentId: string | null;
  memberAccess: PageMemberAccess | null;
}

/**
 * Resolves permissions for every page of a workspace in one pass over its tree (used by the tree, search and trash),
 * with exactly the same rule as `resolveDocumentPermissions` for a single page.
 */
export function resolveTreePermissions(
  nodes: readonly TreeAccessNode[],
  workspaceRole: WorkspaceRole | null,
  shares: ReadonlyMap<string, DocumentAccessLevel>,
): Map<string, DocumentPermissions> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inherited = new Map<string, { memberCap: PageMemberAccess | null; shareLevel: AccessLevel }>();
  const inheritedOf = (id: string): { memberCap: PageMemberAccess | null; shareLevel: AccessLevel } => {
    const known = inherited.get(id);
    if (known) return known;
    // Walk up iteratively until a resolved ancestor (or the root), then resolve back down: deep trees do not recurse.
    const path: TreeAccessNode[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current && !inherited.has(current.id) && !seen.has(current.id)) {
      seen.add(current.id);
      path.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    let above = current ? inherited.get(current.id) : undefined;
    for (const node of path.reverse()) {
      above = {
        memberCap: stricterCap(above?.memberCap ?? null, node.memberAccess),
        shareLevel: maxLevel(above?.shareLevel, shares.get(node.id)),
      };
      inherited.set(node.id, above);
    }
    return inherited.get(id) ?? { memberCap: null, shareLevel: 'NONE' };
  };

  return new Map(
    nodes.map((node) => {
      const { memberCap, shareLevel } = inheritedOf(node.id);
      return [
        node.id,
        resolveDocumentPermissions({
          workspaceRole,
          memberCap,
          shareLevel: shareLevel === 'NONE' ? null : shareLevel,
          linkLevel: null,
          deleted: false,
        }),
      ];
    }),
  );
}

export function hasCapability(permissions: DocumentPermissions, capability: DocumentCapability): boolean {
  switch (capability) {
    case 'view':
      return permissions.canView;
    case 'comment':
      return permissions.canComment;
    case 'edit':
      return permissions.canEdit;
    case 'manage':
      return permissions.canManage;
    case 'restrict':
      return permissions.canRestrict;
  }
}
