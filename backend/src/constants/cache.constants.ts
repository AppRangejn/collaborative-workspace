export const CACHE_TTL_SECONDS = {
  DOCUMENT_TREE: 300,
  PUBLIC_PAGE: 300,
} as const;

export const CACHE_FILL = {
  LOCK_SUFFIX: ':filling',
  LOCK_MS: 5_000,
  WAIT_MS: 1_000,
  POLL_MS: 25,
} as const;

export const CACHE_KEYS = {
  treeVersion: (workspaceId: string) => `cache:tree-version:${workspaceId}`,
  treePrefix: (workspaceId: string) => `cache:tree:${workspaceId}:`,
  publicPageVersion: (slug: string) => `cache:public-page-version:${slug}`,
  publicPagePrefix: (slug: string) => `cache:public-page:${slug}:`,
} as const;
