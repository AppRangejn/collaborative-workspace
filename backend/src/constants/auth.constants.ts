export const IS_PUBLIC_ROUTE_KEY = 'isPublicRoute';
export const INTERNAL_CALLER_UNTHROTTLED_KEY = 'internalCallerUnthrottled';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const OPAQUE_TOKEN_BYTES = 32;
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_REUSE_GRACE_MS = 10_000;
export const COLLAB_TICKET_TTL_SECONDS = 60;
export const COLLAB_TICKET_CLOCK_SKEW_MS = 5_000;
export const usedCollabTicketKey = (ticketId: string): string => `collab:ticket-used:${ticketId}`;
export const REFRESH_TOKEN_CLEANUP_EVERY_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_CLEANUP_BATCH = 5_000;
export const REFRESH_TOKEN_CLEANUP_MAX_BATCHES = 20;
