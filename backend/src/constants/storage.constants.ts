export const PRESIGNED_URL_TTL_SECONDS = 300;
export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024;

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;

export type AttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export const PENDING_UPLOAD_TTL_MS = 15 * 60 * 1000;
export const UNREFERENCED_ATTACHMENT_GRACE_MS = 24 * 60 * 60 * 1000;
export const STORAGE_CLEANUP_EVERY_MS = 15 * 60 * 1000;
export const STORAGE_CLEANUP_PAGE_SIZE = 200;
export const STORAGE_REFERENCE_RECHECK_MS = 24 * 60 * 60 * 1000;
export const STORAGE_REFERENCE_CHECKS_PER_RUN = 2_000;
export const STORAGE_CONTENT_SCAN_TTL_MS = 30_000;
