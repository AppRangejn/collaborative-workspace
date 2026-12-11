import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ActionButton } from '@/components/shell/action-button';
import { formatDateTime } from '@/components/ui/format';
import { EmptyState, SkeletonList } from '@/components/ui/states';
import { getTrash, getWorkspace } from '@/lib/data/loaders';
import { restoreDocument } from '../../../actions';

export const metadata: Metadata = { title: 'Trash' };

interface Props {
  params: Promise<{ workspaceId: string }>;
}

async function TrashList({ params }: Props) {
  const { workspaceId } = await params;
  const [workspace, pages] = await Promise.all([getWorkspace(workspaceId), getTrash(workspaceId)]);
  if (pages.length === 0) return <EmptyState title="Trash is empty" description="Deleted pages stay here so they can be restored." />;
  const canRestore = workspace.role !== 'VIEWER';
  return (
    <ul className="flex flex-col divide-y divide-zinc-100 rounded-lg border border-zinc-200">
      {pages.map((page) => (
        <li key={page.id} className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="flex flex-col">
            <span className="text-sm font-medium">{page.title || 'Untitled'}</span>
            <span className="text-xs text-zinc-500">Last edited {formatDateTime(page.updatedAt)}</span>
          </span>
          {canRestore && (
            <ActionButton size="sm" variant="secondary" action={restoreDocument.bind(null, workspaceId, page.id)}>
              Restore
            </ActionButton>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function TrashPage(props: Props) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-10">
      <h1 className="text-2xl font-semibold">Trash</h1>
      <Suspense fallback={<SkeletonList rows={3} label="Loading trash" />}>
        <TrashList {...props} />
      </Suspense>
    </main>
  );
}
