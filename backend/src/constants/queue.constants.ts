export const QUEUES = {
  SEARCH_INDEX: 'search-index',
  BILLING_WEBHOOK: 'billing-webhook',
  PAGE_REVALIDATION: 'page-revalidation',
  NOTIFICATIONS: 'notifications',
  STORAGE_CLEANUP: 'storage-cleanup',
  AUTH_CLEANUP: 'auth-cleanup',
} as const;

export const QUEUE_WORKER_OPTIONS = { autorun: false } as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOBS = {
  INDEX_DOCUMENT: 'index-document',
  PROCESS_BILLING_EVENT: 'process-billing-event',
  REVALIDATE_PUBLIC_PAGE: 'revalidate-public-page',
  NOTIFY_MENTION: 'notify-mention',
  NOTIFY_COMMENT_REPLY: 'notify-comment-reply',
  NOTIFY_DOCUMENT_SHARED: 'notify-document-shared',
  NOTIFY_WORKSPACE_INVITATION: 'notify-workspace-invitation',
  CLEANUP_STORAGE: 'cleanup-storage',
  CLEANUP_REFRESH_TOKENS: 'cleanup-refresh-tokens',
} as const;

export const SEARCH_INDEX_DEBOUNCE_MS = 10_000;
export const PAGE_REVALIDATION_DEBOUNCE_MS = 5_000;
export const DEBOUNCE_RELEASE_MARGIN_MS = 500;
export const PAGE_REVALIDATION_FOLLOW_UP_MS = 5_000;
