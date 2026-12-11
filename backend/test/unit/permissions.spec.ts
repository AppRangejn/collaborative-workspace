import { describe, expect, it } from 'vitest';
import { DocumentAccessLevel, WorkspaceRole } from '../../src/generated/prisma/enums.js';
import {
  hasCapability,
  maxLevel,
  NO_PERMISSIONS,
  resolveDocumentPermissions,
  type DocumentCapability,
  type PermissionInput,
} from '../../src/modules/documents/access/permissions.js';
import { canAssignRole, canInviteWithRole, canManageWorkspace, hasWorkspaceRole } from '../../src/modules/workspaces/access/workspace-roles.js';

const input = (overrides: Partial<PermissionInput>): PermissionInput => ({
  workspaceRole: null,
  shareLevel: null,
  linkLevel: null,
  deleted: false,
  ...overrides,
});

const capabilities = (overrides: Partial<PermissionInput>): DocumentCapability[] => {
  const permissions = resolveDocumentPermissions(input(overrides));
  return (['view', 'comment', 'edit', 'manage'] as const).filter((c) => hasCapability(permissions, c));
};

describe('resolveDocumentPermissions', () => {
  it.each([
    [WorkspaceRole.OWNER, ['view', 'comment', 'edit', 'manage']],
    [WorkspaceRole.ADMIN, ['view', 'comment', 'edit', 'manage']],
    [WorkspaceRole.EDITOR, ['view', 'comment', 'edit', 'manage']],
    [WorkspaceRole.VIEWER, ['view']],
  ])('workspace role %s grants %j', (role, expected) => {
    expect(capabilities({ workspaceRole: role })).toEqual(expected);
  });

  it('grants nothing without a role, share or link', () => {
    expect(resolveDocumentPermissions(input({}))).toEqual(NO_PERMISSIONS);
  });

  it.each([
    [DocumentAccessLevel.VIEW, ['view']],
    [DocumentAccessLevel.COMMENT, ['view', 'comment']],
    [DocumentAccessLevel.EDIT, ['view', 'comment', 'edit']],
  ])('a direct share with %s for a non-member grants %j but never manage', (level, expected) => {
    expect(capabilities({ shareLevel: level })).toEqual(expected);
  });

  it('a share upgrades a workspace Viewer to the shared level for that document only', () => {
    expect(capabilities({ workspaceRole: WorkspaceRole.VIEWER, shareLevel: DocumentAccessLevel.EDIT })).toEqual([
      'view',
      'comment',
      'edit',
    ]);
  });

  it('a weaker share never downgrades a stronger workspace role', () => {
    expect(resolveDocumentPermissions(input({ workspaceRole: WorkspaceRole.EDITOR, shareLevel: DocumentAccessLevel.VIEW })).level).toBe(
      'EDIT',
    );
  });

  it('a link grants its level and combines with other sources by maximum', () => {
    expect(capabilities({ linkLevel: DocumentAccessLevel.VIEW })).toEqual(['view']);
    expect(resolveDocumentPermissions(input({ shareLevel: DocumentAccessLevel.COMMENT, linkLevel: DocumentAccessLevel.EDIT })).level).toBe(
      'EDIT',
    );
  });

  it('a deleted document is inaccessible regardless of role, share or link', () => {
    expect(
      resolveDocumentPermissions(
        input({
          workspaceRole: WorkspaceRole.OWNER,
          shareLevel: DocumentAccessLevel.EDIT,
          linkLevel: DocumentAccessLevel.EDIT,
          deleted: true,
        }),
      ),
    ).toEqual(NO_PERMISSIONS);
  });

  it('maxLevel ignores missing levels and picks the strongest', () => {
    expect(maxLevel(null, undefined)).toBe('NONE');
    expect(maxLevel('VIEW', null, 'COMMENT', 'VIEW')).toBe('COMMENT');
  });
});

describe('workspace roles', () => {
  it('orders roles by rank', () => {
    expect(hasWorkspaceRole(WorkspaceRole.ADMIN, WorkspaceRole.EDITOR)).toBe(true);
    expect(hasWorkspaceRole(WorkspaceRole.VIEWER, WorkspaceRole.EDITOR)).toBe(false);
    expect(hasWorkspaceRole(null, WorkspaceRole.VIEWER)).toBe(false);
    expect(canManageWorkspace(WorkspaceRole.ADMIN)).toBe(true);
    expect(canManageWorkspace(WorkspaceRole.EDITOR)).toBe(false);
  });

  it.each([
    [WorkspaceRole.OWNER, WorkspaceRole.ADMIN, WorkspaceRole.VIEWER, true],
    [WorkspaceRole.OWNER, WorkspaceRole.EDITOR, WorkspaceRole.ADMIN, true],
    [WorkspaceRole.OWNER, WorkspaceRole.EDITOR, WorkspaceRole.OWNER, false],
    [WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.VIEWER, true],
    [WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, WorkspaceRole.ADMIN, false],
    [WorkspaceRole.ADMIN, WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, false],
    [WorkspaceRole.ADMIN, WorkspaceRole.OWNER, WorkspaceRole.VIEWER, false],
    [WorkspaceRole.EDITOR, WorkspaceRole.VIEWER, WorkspaceRole.EDITOR, false],
  ])('%s changing %s to %s → %s', (actor, target, next, allowed) => {
    expect(canAssignRole(actor, target, next)).toBe(allowed);
  });

  it.each([
    [WorkspaceRole.OWNER, WorkspaceRole.ADMIN, true],
    [WorkspaceRole.OWNER, WorkspaceRole.OWNER, false],
    [WorkspaceRole.ADMIN, WorkspaceRole.EDITOR, true],
    [WorkspaceRole.ADMIN, WorkspaceRole.VIEWER, true],
    [WorkspaceRole.ADMIN, WorkspaceRole.ADMIN, false],
    [WorkspaceRole.EDITOR, WorkspaceRole.VIEWER, false],
  ])('%s inviting as %s → %s', (actor, role, allowed) => {
    expect(canInviteWithRole(actor, role)).toBe(allowed);
  });
});
