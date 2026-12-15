export const CONTENT_LIMITS = {
  TITLE_MAX: 500,
  DESCRIPTION_MAX: 160,
  COMMENT_MAX: 10_000,
  CODE_LANGUAGE_MAX: 32,
  ALT_MAX: 500,
  URL_MAX: 2048,
} as const;

export const ALLOWED_LINK_PROTOCOLS = ['http:', 'https:', 'mailto:'] as const;

/**
 * Pages can be nested at most this many levels deep (a root page is level 1). Permissions are resolved by walking
 * the ancestor chain with a bounded recursive query (see `DocumentAccessService`); a deeper tree would cut that walk
 * short and silently drop restrictions set on distant ancestors, so create and move refuse to go past this limit.
 */
export const MAX_PAGE_DEPTH = 64;
