import type { TreeNode } from '@/lib/api/contracts';

export interface TreeItem extends TreeNode {
  children: TreeItem[];
}

export type DropPlacement = 'before' | 'after' | 'inside';

export interface MoveRequest {
  parentId: string | null;
  afterId: string | null;
}

const byPosition = (a: TreeNode, b: TreeNode) => a.position - b.position || a.id.localeCompare(b.id);

export function buildTree(nodes: TreeNode[]): TreeItem[] {
  const items = new Map<string, TreeItem>(nodes.map((node) => [node.id, { ...node, children: [] }]));
  const roots: TreeItem[] = [];
  for (const item of items.values()) {
    const parent = item.parentId ? items.get(item.parentId) : undefined;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }
  const sort = (list: TreeItem[]) => {
    list.sort(byPosition);
    list.forEach((item) => sort(item.children));
  };
  sort(roots);
  return roots;
}

export function isDescendant(nodes: TreeNode[], ancestorId: string, candidateId: string | null): boolean {
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));
  let current = candidateId;
  const visited = new Set<string>();
  while (current && !visited.has(current)) {
    if (current === ancestorId) return true;
    visited.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

function siblings(nodes: TreeNode[], parentId: string | null, excludeId: string): TreeNode[] {
  return nodes.filter((node) => node.parentId === parentId && node.id !== excludeId).sort(byPosition);
}

export function computeMove(nodes: TreeNode[], draggedId: string, targetId: string, placement: DropPlacement): MoveRequest | null {
  const dragged = nodes.find((node) => node.id === draggedId);
  const target = nodes.find((node) => node.id === targetId);
  if (!dragged || !target || draggedId === targetId) return null;

  const parentId = placement === 'inside' ? target.id : target.parentId;
  if (parentId && isDescendant(nodes, draggedId, parentId)) return null;

  const list = siblings(nodes, parentId, draggedId);
  let afterId: string | null;
  if (placement === 'inside') {
    afterId = list.at(-1)?.id ?? null;
  } else if (placement === 'after') {
    afterId = target.id;
  } else {
    const index = list.findIndex((node) => node.id === target.id);
    afterId = index > 0 ? (list[index - 1]?.id ?? null) : null;
  }

  const currentList = nodes.filter((node) => node.parentId === dragged.parentId).sort(byPosition);
  const currentIndex = currentList.findIndex((node) => node.id === draggedId);
  const currentAfter = currentIndex > 0 ? (currentList[currentIndex - 1]?.id ?? null) : null;
  if (parentId === dragged.parentId && afterId === currentAfter) return null;

  return { parentId, afterId };
}

export function applyMove(nodes: TreeNode[], draggedId: string, move: MoveRequest): TreeNode[] {
  const list = siblings(nodes, move.parentId, draggedId);
  const afterIndex = move.afterId ? list.findIndex((node) => node.id === move.afterId) : -1;
  const previous = afterIndex >= 0 ? list[afterIndex] : undefined;
  const next = list[afterIndex + 1];
  const position =
    previous && next ? (previous.position + next.position) / 2 : previous ? previous.position + 1 : next ? next.position - 1 : 1;
  return nodes.map((node) => (node.id === draggedId ? { ...node, parentId: move.parentId, position } : node));
}

export function placementFromPointer(offsetY: number, height: number): DropPlacement {
  if (offsetY < height * 0.25) return 'before';
  if (offsetY > height * 0.75) return 'after';
  return 'inside';
}
