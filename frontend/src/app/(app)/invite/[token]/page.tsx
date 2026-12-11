import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { SkeletonList } from '@/components/ui/states';
import { getCurrentUser } from '@/lib/data/loaders';
import { acceptInvitationToken } from '../../actions';

export const metadata: Metadata = { title: 'Invitation' };

interface Props {
  params: Promise<{ token: string }>;
}

async function Invitation({ params }: Props) {
  const [{ token }, user] = await Promise.all([params, getCurrentUser()]);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-zinc-600">
        You are signed in as <strong>{user.email}</strong>. The invitation must have been sent to this address.
      </p>
      <ActionButton action={acceptInvitationToken.bind(null, token)}>Accept invitation</ActionButton>
    </div>
  );
}

export default function InvitePage(props: Props) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-xl border border-zinc-200 p-8">
        <h1 className="mb-4 text-xl font-semibold">Join a workspace</h1>
        <Suspense fallback={<SkeletonList rows={2} />}>
          <Invitation {...props} />
        </Suspense>
      </div>
    </main>
  );
}
