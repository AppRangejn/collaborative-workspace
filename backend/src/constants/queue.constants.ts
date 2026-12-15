export const QUEUES = {
  SEARCH_INDEX: 'search-index',
  BILLING_WEBHOOK: 'billing-webhook',
  PAGE_REVALIDATION: 'page-revalidation',
  NOTIFICATIONS: 'notifications',
  STORAGE_CLEANUP: 'storage-cleanup',
  AUTH_CLEANUP: 'auth-cleanup',
  DOCUMENT_PROJECTION: 'document-projection',
  DOCUMENT_COMPACTION: 'document-compaction',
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
  PROJECT_DOCUMENT: 'project-document',
  COMPACT_DOCUMENT: 'compact-document',
  SWEEP_UNPROJECTED_UPDATES: 'sweep-unprojected-updates',
  CLEANUP_WORKSPACE_STORAGE: 'cleanup-workspace-storage',
} as const;

export const SEARCH_INDEX_DEBOUNCE_MS = 10_000;
export const PAGE_REVALIDATION_DEBOUNCE_MS = 5_000;
export const DEBOUNCE_RELEASE_MARGIN_MS = 500;
export const PAGE_REVALIDATION_FOLLOW_UP_MS = 5_000;

/** Delay between the last flush and recomputing title/text/blocks; flushes in that window share one job. */
export const DOCUMENT_PROJECTION_DEBOUNCE_MS = 2_000;

/**
 * Safety net for lost projection jobs: every `UNPROJECTED_SWEEP_EVERY_MS` documents whose log has rows older than
 * `UNPROJECTED_GRACE_MS` without `projected_at` are re-enqueued. The grace period is well above the debounce plus
 * the queue's retry backoff, so documents whose projection is merely pending are not picked up.
 */
export const UNPROJECTED_SWEEP_EVERY_MS = 5 * 60 * 1000;
export const UNPROJECTED_GRACE_MS = 2 * 60 * 1000;
export const UNPROJECTED_SWEEP_BATCH = 500;
