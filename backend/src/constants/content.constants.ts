export const CONTENT_LIMITS = {
  TITLE_MAX: 500,
  DESCRIPTION_MAX: 160,
  COMMENT_MAX: 10_000,
  CODE_LANGUAGE_MAX: 32,
  ALT_MAX: 500,
  URL_MAX: 2048,
} as const;

export const ALLOWED_LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'] as const;
