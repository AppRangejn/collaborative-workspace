export type CollabEvent =
  | { type: 'access-changed'; workspaceId?: string; documentIds?: string[]; userIds?: string[] }
  | { type: 'documents-deleted'; documentIds: string[] }
  | { type: 'document-update'; documentId: string; update: string; origin: string; stored?: boolean }
  | { type: 'updates-persisted'; documentId: string; hashes: string[]; origin: string }
  // `restore`: close every connection to the document first (clients reconnect once the restore lock is gone).
  | { type: 'flush-request'; documentId: string; requestId: string; reason?: 'restore' }
  | { type: 'flush-done'; requestId: string; ok: boolean }
  | { type: 'restore-finished'; documentId: string }
  | { type: 'sync-request'; documentId: string; stateVector: string; origin: string };

export type CollabEventType = CollabEvent['type'];

export type CollabEventOf<T extends CollabEventType> = Extract<CollabEvent, { type: T }>;
