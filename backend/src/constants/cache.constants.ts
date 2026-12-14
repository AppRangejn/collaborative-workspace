export const CACHE_TTL_SECONDS = {
  DOCUMENT_TREE: 300,
  PUBLIC_PAGE: 300,
} as const;

export const CACHE_KEYS = {
  treeVersion: (workspaceId: string) => `cache:tree-version:${workspaceId}`,
  treePrefix: (workspaceId: string) => `cache:tree:${workspaceId}:`,
  tree: (workspaceId: string, version: number) => `cache:tree:${workspaceId}:${version}`,
  publicPageVersion: (slug: string) => `cache:public-page-version:${slug}`,
  publicPagePrefix: (slug: string) => `cache:public-page:${slug}:`,
  publicPage: (slug: string, version: number) => `cache:public-page:${slug}:${version}`,
} as const;
