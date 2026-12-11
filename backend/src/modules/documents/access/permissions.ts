import { DocumentAccessLevel, WorkspaceRole } from '../../../generated/prisma/enums.js';

export type AccessLevel = 'NONE' | DocumentAccessLevel;

export interface DocumentPermissions {
  level: AccessLevel;
  canView: boolean;
  canComment: boolean;
  canEdit: boolean;
  canManage: boolean;
}

export interface PermissionInput {
  workspaceRole: WorkspaceRole | null;
  shareLevel: DocumentAccessLevel | null;
  linkLevel: DocumentAccessLevel | null;
  deleted: boolean;
}

export type DocumentCapability = 'view' | 'comment' | 'edit' | 'manage';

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

export const NO_PERMISSIONS: DocumentPermissions = {
  level: 'NONE',
  canView: false,
  canComment: false,
  canEdit: false,
  canManage: false,
};

export function maxLevel(...levels: (AccessLevel | null | undefined)[]): AccessLevel {
  return levels.reduce<AccessLevel>(
    (best, level) => (level && LEVEL_RANK[level] > LEVEL_RANK[best] ? level : best),
    'NONE',
  );
}

export function resolveDocumentPermissions(input: PermissionInput): DocumentPermissions {
  if (input.deleted) return NO_PERMISSIONS;

  const level = maxLevel(
    input.workspaceRole ? ROLE_LEVEL[input.workspaceRole] : null,
    input.shareLevel,
    input.linkLevel,
  );
  const rank = LEVEL_RANK[level];

  return {
    level,
    canView: rank >= LEVEL_RANK.VIEW,
    canComment: rank >= LEVEL_RANK.COMMENT,
    canEdit: rank >= LEVEL_RANK.EDIT,
    canManage: input.workspaceRole !== null && MANAGING_ROLES.has(input.workspaceRole),
  };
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
  }
}
