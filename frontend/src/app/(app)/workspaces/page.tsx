import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { ActionForm } from '@/components/shell/action-form';
import { Input } from '@/components/ui/field';
import { formatDate } from '@/components/ui/format';
import { EmptyState, SkeletonList } from '@/components/ui/states';
import { SubmitButton } from '@/components/ui/submit-button';
import { getMyInvitations, getSharedWithMe, getWorkspaces } from '@/lib/data/loaders';
import { acceptInvitation, createWorkspace, declineInvitation } from '../actions';

export const metadata: Metadata = { title: 'Workspaces' };

const ROLE_LABEL = { OWNER: 'Owner', ADMIN: 'Admin', EDITOR: 'Editor', VIEWER: 'Viewer' } as const;

async function WorkspaceList() {
  const workspaces = await getWorkspaces();
  if (workspaces.length === 0) {
    return <EmptyState title="No workspaces yet" description="Create a workspace to start writing with your team." />;
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {workspaces.map((workspace) => (
        <li key={workspace.id}>
          <Link href={`/w/${workspace.id}`} className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-4 hover:border-zinc-400">
            <span className="font-medium">{workspace.name}</span>
            <span className="text-xs text-zinc-500">
              {ROLE_LABEL[workspace.role]} · {workspace.plan} plan · since {formatDate(workspace.createdAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function PendingInvitations() {
  const invitations = await getMyInvitations();
  if (invitations.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="invitations-heading">
      <h2 id="invitations-heading" className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
        Invitations
      </h2>
      <ul className="flex flex-col gap-2">
        {invitations.map((invitation) => (
          <li key={invitation.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <span className="flex-1 text-sm">
              <strong>{invitation.invitedByName ?? 'Someone'}</strong> invited you to <strong>{invitation.workspace.name}</strong> as{' '}
              {ROLE_LABEL[invitation.role]}
            </span>
            <ActionButton size="sm" action={acceptInvitation.bind(null, invitation.id)}>
              Accept
            </ActionButton>
            <ActionButton size="sm" variant="secondary" action={declineInvitation.bind(null, invitation.id)}>
              Decline
            </ActionButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function SharedWithMe() {
  const documents = await getSharedWithMe();
  if (documents.length === 0) return <p className="text-sm text-zinc-500">Pages shared with you directly will appear here.</p>;
  return (
    <ul className="flex flex-col divide-y divide-zinc-100 rounded-lg border border-zinc-200">
      {documents.map((document) => (
        <li key={document.id}>
          <Link href={`/d/${document.id}`} className="flex items-center justify-between px-4 py-2.5 text-sm hover:bg-zinc-50">
            <span className="truncate">{document.title || 'Untitled'}</span>
            <span className="text-xs text-zinc-500">{document.level.toLowerCase()}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function WorkspacesPage() {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-6 py-10">
      <Suspense fallback={null}>
        <PendingInvitations />
      </Suspense>

      <section className="flex flex-col gap-4" aria-labelledby="workspaces-heading">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 id="workspaces-heading" className="text-2xl font-semibold">
            Your workspaces
          </h1>
          <ActionForm action={createWorkspace} className="flex items-start gap-2">
            <Input name="name" required maxLength={100} placeholder="New workspace name" aria-label="New workspace name" className="w-56" />
            <SubmitButton>Create</SubmitButton>
          </ActionForm>
        </div>
        <Suspense fallback={<SkeletonList rows={2} label="Loading workspaces" />}>
          <WorkspaceList />
        </Suspense>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="shared-heading">
        <h2 id="shared-heading" className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
          Shared with me
        </h2>
        <Suspense fallback={<SkeletonList rows={3} label="Loading shared pages" />}>
          <SharedWithMe />
        </Suspense>
      </section>
    </main>
  );
}
