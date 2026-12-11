export type CollabEvent =
  | { type: 'access-changed'; workspaceId?: string; documentIds?: string[] }
  | { type: 'documents-deleted'; documentIds: string[] }
  | { type: 'document-update'; documentId: string; update: string; origin: string; refreshProjection?: boolean }
  | { type: 'flush-request'; documentId: string; requestId: string }
  | { type: 'flush-done'; requestId: string }
  | { type: 'sync-request'; documentId: string; stateVector: string; origin: string };

export type CollabEventType = CollabEvent['type'];

export type CollabEventOf<T extends CollabEventType> = Extract<CollabEvent, { type: T }>;
