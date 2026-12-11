import Link from 'next/link';
import type { Workspace } from '@/lib/api/contracts';
import { getTree, getWorkspace } from '@/lib/data/loaders';
import { DocumentTree } from '../tree/document-tree';

const canEdit = (role: Workspace['role']) => role !== 'VIEWER';
const canManage = (role: Workspace['role']) => role === 'OWNER' || role === 'ADMIN';

export async function WorkspaceSidebar({ workspaceId }: { workspaceId: string }) {
  const [workspace, tree] = await Promise.all([getWorkspace(workspaceId), getTree(workspaceId)]);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-0.5 px-1">
        <Link href={`/w/${workspace.id}`} className="truncate font-semibold">
          {workspace.name}
        </Link>
        <span className="text-xs text-zinc-500">
          {workspace.role.toLowerCase()} · {workspace.plan} plan
        </span>
      </div>
      <search className="px-1">
        <form action={`/w/${workspace.id}/search`}>
        <input
          type="search"
          name="q"
          placeholder="Search pages"
          aria-label="Search pages"
          maxLength={200}
          className="h-8 w-full rounded-md border border-zinc-300 bg-white px-2 text-sm focus:border-zinc-900 focus:outline-none"
        />
        </form>
      </search>
      <DocumentTree workspaceId={workspace.id} nodes={tree} canEdit={canEdit(workspace.role)} />
      <nav aria-label="Workspace" className="mt-auto flex flex-col gap-0.5 border-t border-zinc-200 pt-3 text-sm">
        <Link href={`/w/${workspace.id}/trash`} className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-100">
          Trash
        </Link>
        <Link href={`/w/${workspace.id}/settings`} className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-100">
          {canManage(workspace.role) ? 'Settings & members' : 'Members'}
        </Link>
        <Link href={`/w/${workspace.id}/billing`} className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-100">
          Plan & billing
        </Link>
      </nav>
    </div>
  );
}
