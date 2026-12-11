'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { browserApi } from '@/lib/api/browser';
import type { DocumentDetails, TreeNode } from '@/lib/api/contracts';
import { errorMessage } from '@/lib/api/errors';
import { Alert } from '../ui/alert';
import { cn } from '../ui/cn';
import { applyMove, buildTree, computeMove, placementFromPointer, type DropPlacement, type TreeItem } from './tree-model';

interface DocumentTreeProps {
  workspaceId: string;
  nodes: TreeNode[];
  canEdit: boolean;
}

interface DropTarget {
  id: string;
  placement: DropPlacement;
}

export function DocumentTree({ workspaceId, nodes: initialNodes, canEdit }: DocumentTreeProps) {
  const router = useRouter();
  const params = useParams<{ documentId?: string }>();
  const activeId = typeof params.documentId === 'string' ? params.documentId : null;
  const [source, setSource] = useState(initialNodes);
  const [nodes, setNodes] = useState(initialNodes);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (source !== initialNodes) {
    setSource(initialNodes);
    setNodes(initialNodes);
  }

  const open = useMemo(() => {
    const result = new Set(expanded);
    const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
    let parent = activeId ? (parents.get(activeId) ?? null) : null;
    while (parent && !result.has(parent)) {
      result.add(parent);
      parent = parents.get(parent) ?? null;
    }
    return result;
  }, [expanded, nodes, activeId]);

  const tree = useMemo(() => buildTree(nodes), [nodes]);

  const create = async (parentId: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const created = await browserApi.post<DocumentDetails>(`/workspaces/${workspaceId}/documents`, { parentId });
      if (parentId) setExpanded((current) => new Set(current).add(parentId));
      router.push(`/w/${workspaceId}/d/${created.id}`);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: TreeItem) => {
    if (!window.confirm(`Move “${item.title || 'Untitled'}” and its subpages to trash?`)) return;
    setError(null);
    try {
      await browserApi.delete(`/documents/${item.id}`);
      if (activeId && (activeId === item.id || isInside(item, activeId))) router.push(`/w/${workspaceId}`);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const move = async (draggedId: string, target: DropTarget) => {
    const request = computeMove(nodes, draggedId, target.id, target.placement);
    if (!request) return;
    const previous = nodes;
    setNodes(applyMove(nodes, draggedId, request));
    if (request.parentId) setExpanded((current) => new Set(current).add(request.parentId as string));
    try {
      const updated = await browserApi.post<TreeNode[]>(`/documents/${draggedId}/move`, request);
      setNodes(updated);
      router.refresh();
    } catch (caught) {
      setNodes(previous);
      setError(errorMessage(caught));
    }
  };

  const toggle = (id: string) =>
    setExpanded(() => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderItem = (item: TreeItem, depth: number): React.ReactNode => {
    const isOpen = open.has(item.id);
    const target = drop?.id === item.id ? drop.placement : null;
    return (
      <li key={item.id} role="treeitem" aria-expanded={item.children.length > 0 ? isOpen : undefined} aria-selected={activeId === item.id}>
        <div
          draggable={canEdit}
          onDragStart={(event) => {
            setDragged(item.id);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.id);
          }}
          onDragEnd={() => {
            setDragged(null);
            setDrop(null);
          }}
          onDragOver={(event) => {
            if (!dragged || dragged === item.id) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const placement = placementFromPointer(event.clientY - rect.top, rect.height);
            if (!computeMove(nodes, dragged, item.id, placement)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (drop?.id !== item.id || drop.placement !== placement) setDrop({ id: item.id, placement });
          }}
          onDragLeave={() => setDrop((current) => (current?.id === item.id ? null : current))}
          onDrop={(event) => {
            event.preventDefault();
            if (dragged && drop) void move(dragged, drop);
            setDragged(null);
            setDrop(null);
          }}
          className={cn(
            'group relative flex h-8 items-center gap-1 rounded-md pr-1 text-sm',
            activeId === item.id ? 'bg-zinc-200 font-medium text-zinc-900' : 'text-zinc-700 hover:bg-zinc-100',
            target === 'inside' && 'ring-2 ring-blue-400',
            dragged === item.id && 'opacity-50',
          )}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          {target === 'before' && <span className="absolute inset-x-0 top-0 h-0.5 bg-blue-500" aria-hidden />}
          {target === 'after' && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-500" aria-hidden />}
          <button
            type="button"
            onClick={() => toggle(item.id)}
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            className={cn('flex size-5 items-center justify-center rounded text-xs text-zinc-500 hover:bg-zinc-200', item.children.length === 0 && 'invisible')}
          >
            {isOpen ? '▾' : '▸'}
          </button>
          <Link href={`/w/${workspaceId}/d/${item.id}`} className="flex-1 truncate" draggable={false}>
            {item.icon ? `${item.icon} ` : ''}
            {item.title || 'Untitled'}
          </Link>
          {item.isPublished && <span className="text-[10px] text-emerald-600" title="Published">●</span>}
          {canEdit && (
            <span className="hidden items-center group-hover:flex group-focus-within:flex">
              <button type="button" aria-label={`Add a page inside ${item.title || 'Untitled'}`} disabled={busy} onClick={() => void create(item.id)} className="flex size-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200">
                +
              </button>
              <button type="button" aria-label={`Delete ${item.title || 'Untitled'}`} onClick={() => void remove(item)} className="flex size-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200 hover:text-red-600">
                ×
              </button>
            </span>
          )}
        </div>
        {isOpen && item.children.length > 0 && <ul role="group">{item.children.map((child) => renderItem(child, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <nav aria-label="Pages" className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Pages</span>
        {canEdit && (
          <button type="button" onClick={() => void create(null)} disabled={busy} className="rounded px-1.5 text-sm text-zinc-600 hover:bg-zinc-200" aria-label="New page">
            + New
          </button>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {tree.length === 0 ? (
        <p className="px-2 text-sm text-zinc-500">{canEdit ? 'No pages yet. Create the first one.' : 'No pages yet.'}</p>
      ) : (
        <ul role="tree" aria-label="Page tree">
          {tree.map((item) => renderItem(item, 0))}
        </ul>
      )}
    </nav>
  );
}

function isInside(item: TreeItem, id: string): boolean {
  return item.children.some((child) => child.id === id || isInside(child, id));
}
