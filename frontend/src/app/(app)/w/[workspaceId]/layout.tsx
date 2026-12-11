import { Suspense } from 'react';
import { WorkspaceSidebar } from '@/components/workspace/sidebar';
import { SkeletonList } from '@/components/ui/states';

interface Props {
  children: React.ReactNode;
  params: Promise<{ workspaceId: string }>;
}

async function Sidebar({ params }: { params: Props['params'] }) {
  const { workspaceId } = await params;
  return <WorkspaceSidebar workspaceId={workspaceId} />;
}

export default function WorkspaceLayout({ children, params }: Props) {
  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-zinc-200 bg-zinc-50 p-3 md:min-h-[calc(100vh-3rem)] md:w-64 md:border-b-0 md:border-r">
        <Suspense fallback={<SkeletonList rows={6} label="Loading workspace" />}>
          <Sidebar params={params} />
        </Suspense>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
