export const CACHE_TTL_SECONDS = {
  DOCUMENT_TREE: 300,
  PUBLIC_PAGE: 300,
} as const;

export const CACHE_KEYS = {
  treeVersion: (workspaceId: string) => `cache:tree-version:${workspaceId}`,
  tree: (workspaceId: string, version: number) => `cache:tree:${workspaceId}:${version}`,
  publicPage: (slug: string) => `cache:public-page:${slug}`,
} as const;
