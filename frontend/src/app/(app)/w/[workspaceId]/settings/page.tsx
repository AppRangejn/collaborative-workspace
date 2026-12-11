import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { ActionForm } from '@/components/shell/action-form';
import { Field, Input, Select } from '@/components/ui/field';
import { formatDate } from '@/components/ui/format';
import { SkeletonList } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import type { Workspace } from '@/lib/api/contracts';
import { getCurrentUser, getMembers, getWorkspace, getWorkspaceInvitations } from '@/lib/data/loaders';
import { changeMemberRole, deleteWorkspace, inviteMember, removeMember, renameWorkspace, revokeInvitation } from '../../../actions';

export const metadata: Metadata = { title: 'Settings' };

interface Props {
  params: Promise<{ workspaceId: string }>;
}

const ROLE_LABEL = { OWNER: 'Owner', ADMIN: 'Admin', EDITOR: 'Editor', VIEWER: 'Viewer' } as const;
const canManage = (role: Workspace['role']) => role === 'OWNER' || role === 'ADMIN';

function assignable(actor: Workspace['role']): Array<'ADMIN' | 'EDITOR' | 'VIEWER'> {
  return actor === 'OWNER' ? ['ADMIN', 'EDITOR', 'VIEWER'] : ['EDITOR', 'VIEWER'];
}

async function General({ params }: Props) {
  const { workspaceId } = await params;
  const workspace = await getWorkspace(workspaceId);
  if (!canManage(workspace.role)) return null;
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-5" aria-labelledby="general-heading">
      <h2 id="general-heading" className="font-semibold">
        General
      </h2>
      <ActionForm action={renameWorkspace.bind(null, workspace.id)} className="flex flex-col gap-3">
        <Field label="Workspace name" htmlFor="workspace-name">
          <Input id="workspace-name" name="name" defaultValue={workspace.name} required maxLength={100} />
        </Field>
        <SubmitButton className="self-start">Save</SubmitButton>
      </ActionForm>
      {workspace.role === 'OWNER' && (
        <details className="rounded-md border border-red-200 p-3">
          <summary className="cursor-pointer text-sm font-medium text-red-700">Delete workspace</summary>
          <ActionForm action={deleteWorkspace.bind(null, workspace.id)} className="mt-3 flex flex-col gap-2">
            <p className="text-sm text-zinc-600">
              All pages, comments and files are removed permanently. Type <strong>{workspace.name}</strong> to confirm.
            </p>
            <Input name="confirm" aria-label="Workspace name confirmation" autoComplete="off" />
            <SubmitButton variant="danger" className="self-start">
              Delete permanently
            </SubmitButton>
          </ActionForm>
        </details>
      )}
    </section>
  );
}

async function Members({ params }: Props) {
  const { workspaceId } = await params;
  const [workspace, members, me] = await Promise.all([getWorkspace(workspaceId), getMembers(workspaceId), getCurrentUser()]);
  const manage = canManage(workspace.role);
  const roles = assignable(workspace.role);
  return (
    <ul className="flex flex-col divide-y divide-zinc-100">
      {members.map((member) => {
        const editable = manage && member.role !== 'OWNER' && member.user.id !== me.id && (workspace.role === 'OWNER' || member.role !== 'ADMIN');
        return (
          <li key={member.user.id} className="flex flex-wrap items-center gap-3 py-3">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">
                {member.user.name}
                {member.user.id === me.id && <span className="text-zinc-500"> (you)</span>}
              </span>
              <span className="truncate text-xs text-zinc-500">
                {member.user.email} · joined {formatDate(member.joinedAt)}
              </span>
            </span>
            {editable ? (
              <>
                <ActionForm action={changeMemberRole.bind(null, workspaceId, member.user.id)} className="flex items-center gap-2">
                  <Select name="role" defaultValue={member.role} aria-label={`Role of ${member.user.name}`} className="h-8 w-28">
                    {roles.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABEL[role]}
                      </option>
                    ))}
                  </Select>
                  <SubmitButton size="sm" variant="secondary">
                    Update
                  </SubmitButton>
                </ActionForm>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  confirm={`Remove ${member.user.name} from the workspace?`}
                  action={removeMember.bind(null, workspaceId, member.user.id)}
                >
                  Remove
                </ActionButton>
              </>
            ) : (
              <span className="text-xs text-zinc-600">{ROLE_LABEL[member.role]}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

async function Invitations({ params }: Props) {
  const { workspaceId } = await params;
  const workspace = await getWorkspace(workspaceId);
  if (!canManage(workspace.role)) return null;
  const invitations = await getWorkspaceInvitations(workspaceId);
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-5" aria-labelledby="invite-heading">
      <h2 id="invite-heading" className="font-semibold">
        Invite people
      </h2>
      <ActionForm action={inviteMember.bind(null, workspaceId)} resetOnSuccess className="flex flex-wrap items-start gap-2">
        <Input name="email" type="email" required placeholder="name@company.com" aria-label="Email" className="min-w-56 flex-1" />
        <Select name="role" defaultValue="EDITOR" aria-label="Role" className="w-32">
          {assignable(workspace.role).map((role) => (
            <option key={role} value={role}>
              {ROLE_LABEL[role]}
            </option>
          ))}
        </Select>
        <SubmitButton>Send invite</SubmitButton>
      </ActionForm>
      {invitations.length > 0 && (
        <ul className="flex flex-col divide-y divide-zinc-100">
          {invitations.map((invitation) => (
            <li key={invitation.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="flex-1 truncate">
                {invitation.email} <span className="text-zinc-500">· {ROLE_LABEL[invitation.role]} · expires {formatDate(invitation.expiresAt)}</span>
              </span>
              <ActionButton size="sm" variant="ghost" action={revokeInvitation.bind(null, workspaceId, invitation.id)}>
                Revoke
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function SettingsPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold">Workspace settings</h1>
      <Suspense fallback={<SkeletonList rows={2} label="Loading settings" />}>
        <General {...props} />
      </Suspense>
      <Suspense fallback={<SkeletonList rows={2} label="Loading invitations" />}>
        <Invitations {...props} />
      </Suspense>
      <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-5" aria-labelledby="members-heading">
        <h2 id="members-heading" className="font-semibold">
          Members
        </h2>
        <Suspense fallback={<SkeletonList rows={3} label="Loading members" />}>
          <Members {...props} />
        </Suspense>
      </section>
    </main>
  );
}
