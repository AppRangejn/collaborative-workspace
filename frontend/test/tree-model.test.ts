import { describe, expect, it } from 'vitest';
import { applyMove, buildTree, computeMove, isDescendant, placementFromPointer } from '@/components/tree/tree-model';
import type { TreeNode } from '@/lib/api/contracts';

const node = (id: string, parentId: string | null, position: number): TreeNode => ({
  id,
  parentId,
  position,
  title: id,
  icon: null,
  isPublished: false,
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const nodes = [node('a', null, 1), node('b', null, 2), node('c', null, 3), node('a1', 'a', 1), node('a2', 'a', 2), node('a1x', 'a1', 1)];

describe('tree model', () => {
  it('builds a nested tree ordered by position', () => {
    const tree = buildTree(nodes);
    expect(tree.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(tree[0]?.children.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(tree[0]?.children[0]?.children.map((item) => item.id)).toEqual(['a1x']);
  });

  it('detects descendants', () => {
    expect(isDescendant(nodes, 'a', 'a1x')).toBe(true);
    expect(isDescendant(nodes, 'a1', 'a2')).toBe(false);
  });

  it('computes moves for before, after and inside drops', () => {
    expect(computeMove(nodes, 'c', 'a', 'before')).toEqual({ parentId: null, afterId: null });
    expect(computeMove(nodes, 'a', 'b', 'after')).toEqual({ parentId: null, afterId: 'b' });
    expect(computeMove(nodes, 'c', 'a', 'inside')).toEqual({ parentId: 'a', afterId: 'a2' });
    expect(computeMove(nodes, 'b', 'a1x', 'after')).toEqual({ parentId: 'a1', afterId: 'a1x' });
  });

  it('refuses to move a page into itself or its own subtree', () => {
    expect(computeMove(nodes, 'a', 'a', 'inside')).toBeNull();
    expect(computeMove(nodes, 'a', 'a1', 'inside')).toBeNull();
    expect(computeMove(nodes, 'a', 'a1x', 'before')).toBeNull();
  });

  it('ignores drops that would not change anything', () => {
    expect(computeMove(nodes, 'b', 'a', 'after')).toBeNull();
    expect(computeMove(nodes, 'b', 'c', 'before')).toBeNull();
  });

  it('applies a move optimistically with a position between neighbours', () => {
    const moved = applyMove(nodes, 'c', { parentId: null, afterId: 'a' });
    const c = moved.find((item) => item.id === 'c');
    expect(c?.parentId).toBeNull();
    expect(c?.position).toBe(1.5);
    expect(buildTree(moved).map((item) => item.id)).toEqual(['a', 'c', 'b']);
  });

  it('derives the drop placement from the pointer position', () => {
    expect(placementFromPointer(2, 32)).toBe('before');
    expect(placementFromPointer(16, 32)).toBe('inside');
    expect(placementFromPointer(30, 32)).toBe('after');
  });
});
