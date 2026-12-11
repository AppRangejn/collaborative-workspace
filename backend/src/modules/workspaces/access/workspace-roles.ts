import { WorkspaceRole } from '../../../generated/prisma/enums.js';

const ROLE_RANK: Readonly<Record<WorkspaceRole, number>> = {
  VIEWER: 0,
  EDITOR: 1,
  ADMIN: 2,
  OWNER: 3,
};

export function hasWorkspaceRole(actual: WorkspaceRole | null | undefined, required: WorkspaceRole): boolean {
  return actual != null && ROLE_RANK[actual] >= ROLE_RANK[required];
}

export function canManageWorkspace(role: WorkspaceRole | null | undefined): boolean {
  return hasWorkspaceRole(role, WorkspaceRole.ADMIN);
}

export function canInviteWithRole(actor: WorkspaceRole, role: WorkspaceRole): boolean {
  if (role === WorkspaceRole.OWNER) return false;
  if (actor === WorkspaceRole.OWNER) return true;
  return actor === WorkspaceRole.ADMIN && role !== WorkspaceRole.ADMIN;
}

export function canAssignRole(actor: WorkspaceRole, target: WorkspaceRole, newRole: WorkspaceRole): boolean {
  if (newRole === WorkspaceRole.OWNER || target === WorkspaceRole.OWNER) return false;
  if (actor === WorkspaceRole.OWNER) return true;
  return actor === WorkspaceRole.ADMIN && target !== WorkspaceRole.ADMIN && newRole !== WorkspaceRole.ADMIN;
}
