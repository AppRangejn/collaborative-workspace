export const QUEUES = {
  SEARCH_INDEX: 'search-index',
  BILLING_WEBHOOK: 'billing-webhook',
  PAGE_REVALIDATION: 'page-revalidation',
  NOTIFICATIONS: 'notifications',
  DOCUMENT_SNAPSHOT: 'document-snapshot',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOBS = {
  INDEX_DOCUMENT: 'index-document',
  REMOVE_DOCUMENT_FROM_INDEX: 'remove-document-from-index',
  PROCESS_BILLING_EVENT: 'process-billing-event',
  REVALIDATE_PUBLIC_PAGE: 'revalidate-public-page',
  SEND_MENTION_NOTIFICATION: 'send-mention-notification',
  SEND_WORKSPACE_INVITATION: 'send-workspace-invitation',
  CREATE_DOCUMENT_SNAPSHOT: 'create-document-snapshot',
} as const;

export type JobName = (typeof JOBS)[keyof typeof JOBS];
