import Link from 'next/link';
import { Suspense } from 'react';
import { formatBytes, formatDateTime } from '@/components/ui/format';
import { EmptyState, Skeleton, SkeletonList } from '@/components/ui/states';
import { getBilling, getTree, getWorkspace } from '@/lib/data/loaders';

interface Props {
  params: Promise<{ workspaceId: string }>;
}

async function Heading({ params }: Props) {
  const { workspaceId } = await params;
  const workspace = await getWorkspace(workspaceId);
  return <h1 className="text-2xl font-semibold">{workspace.name}</h1>;
}

async function RecentPages({ params }: Props) {
  const { workspaceId } = await params;
  const tree = await getTree(workspaceId);
  const recent = [...tree].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);
  if (recent.length === 0) {
    return <EmptyState title="This workspace is empty" description="Use “+ New” in the sidebar to create the first page." />;
  }
  return (
    <ul className="flex flex-col divide-y divide-zinc-100 rounded-lg border border-zinc-200">
      {recent.map((page) => (
        <li key={page.id}>
          <Link href={`/w/${workspaceId}/d/${page.id}`} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm hover:bg-zinc-50">
            <span className="truncate">{page.title || 'Untitled'}</span>
            <time className="shrink-0 text-xs text-zinc-500" dateTime={page.updatedAt}>
              {formatDateTime(page.updatedAt)}
            </time>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Meter({ label, used, limit, format = String }: { label: string; used: number; limit: number; format?: (value: number) => string }) {
  const ratio = Math.min(1, limit > 0 ? used / limit : 0);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-xs text-zinc-600">
        <span>{label}</span>
        <span>
          {format(used)} / {format(limit)}
        </span>
      </div>
      <meter
        aria-label={label}
        min={0}
        max={limit}
        value={used}
        high={limit * 0.9}
        className={ratio >= 0.9 ? 'h-1.5 w-full accent-red-500' : 'h-1.5 w-full accent-zinc-800'}
      />
    </div>
  );
}

async function Usage({ params }: Props) {
  const { workspaceId } = await params;
  const billing = await getBilling(workspaceId);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{billing.plan} plan</span>
        <Link href={`/w/${workspaceId}/billing`} className="text-xs underline underline-offset-4">
          Manage
        </Link>
      </div>
      <Meter label="Members" used={billing.usage.members + billing.usage.pendingInvitations} limit={billing.limits.maxMembers} />
      <Meter label="Pages" used={billing.usage.documents} limit={billing.limits.maxDocuments} />
      <Meter label="Storage" used={billing.usage.storageBytes} limit={billing.limits.maxStorageBytes} format={formatBytes} />
    </div>
  );
}

export default function WorkspaceHome({ params }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-6 py-10">
      <Suspense fallback={<Skeleton className="h-8 w-60" />}>
        <Heading params={params} />
      </Suspense>
      <div className="grid gap-8 lg:grid-cols-[1fr_18rem]">
        <section className="flex flex-col gap-3" aria-label="Recently edited">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Recently edited</h2>
          <Suspense fallback={<SkeletonList rows={5} label="Loading pages" />}>
            <RecentPages params={params} />
          </Suspense>
        </section>
        <section className="flex flex-col gap-3" aria-label="Usage">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Usage</h2>
          <Suspense fallback={<Skeleton className="h-40" />}>
            <Usage params={params} />
          </Suspense>
        </section>
      </div>
    </main>
  );
}
