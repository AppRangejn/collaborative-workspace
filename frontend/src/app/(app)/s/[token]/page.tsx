import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { SkeletonList } from '@/components/ui/states';
import { openShareLink } from '../../actions';

export const metadata: Metadata = { title: 'Shared page' };

interface Props {
  params: Promise<{ token: string }>;
}

async function OpenLink({ params }: Props) {
  const { token } = await params;
  return <ActionButton action={openShareLink.bind(null, token)}>Open shared page</ActionButton>;
}

export default function ShareLinkPage(props: Props) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-zinc-200 p-8">
        <h1 className="text-xl font-semibold">A page was shared with you</h1>
        <p className="text-sm text-zinc-600">The link gives access to a single page. Its owner can revoke it at any time.</p>
        <Suspense fallback={<SkeletonList rows={1} />}>
          <OpenLink {...props} />
        </Suspense>
      </div>
    </main>
  );
}
