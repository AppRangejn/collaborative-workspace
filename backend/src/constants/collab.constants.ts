export const COLLAB_WS_PATH = '/collab';

export const YDOC_FIELDS = {
  TITLE: 'title',
  CONTENT: 'content',
} as const;

export const COLLAB_CHANNEL = 'collab:events';
export const collabLiveKey = (documentId: string): string => `collab:live:${documentId}`;
export const COLLAB_LIVE_TTL_SECONDS = 24 * 60 * 60;
export const COLLAB_FLUSH_TIMEOUT_MS = 3_000;
export const COLLAB_PERSIST_MAX_WAIT_MS = 10_000;
export const COLLAB_TX_MAX_WAIT_MS = 10_000;
export const COLLAB_TX_TIMEOUT_MS = 20_000;
export const COLLAB_REMOTE_CONFIRM_MS = 20_000;
export const COLLAB_PUBLISH_BATCH_MS = 40;
export const COLLAB_HANDSHAKES_PER_SECOND = 200;
export const COLLAB_HANDSHAKE_BURST = 400;
export const COLLAB_USER_HANDSHAKES_PER_SECOND = 2;
export const COLLAB_USER_HANDSHAKE_BURST = 20;
export const COLLAB_MAX_CONNECTIONS_PER_USER = 50;
export const COLLAB_SESSION_IDLE_MS = 30_000;
export const COLLAB_AUTO_SNAPSHOTS_KEPT = 50;
export const COLLAB_MAX_MESSAGE_BYTES = 5 * 1024 * 1024;
export const COLLAB_INBOUND_MESSAGES_PER_SECOND = 50;
export const COLLAB_INBOUND_MESSAGE_BURST = 300;
export const COLLAB_INBOUND_BYTES_PER_SECOND = 256 * 1024;
export const COLLAB_INBOUND_BYTES_BURST = 8 * 1024 * 1024;
export const COLLAB_MAX_DOCUMENT_BYTES = 16 * 1024 * 1024;
export const COLLAB_MAX_BUFFERED_BYTES = 2 * COLLAB_MAX_DOCUMENT_BYTES;
export const AWARENESS_STATE_MAX_BYTES = 4 * 1024;

export const WS_CLOSE = {
  TOKEN_EXPIRED: 4001,
  UNAUTHORIZED: 4401,
  FORBIDDEN: 4403,
  NOT_FOUND: 4404,
  DOCUMENT_DELETED: 4410,
  PERMISSIONS_CHANGED: 4409,
  DOCUMENT_TOO_LARGE: 4413,
  RATE_LIMITED: 4529,
} as const;
