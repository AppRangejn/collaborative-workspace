const PUBLIC_PREFIXES = ['/p/', '/api/revalidate', '/api/public/'];
// The middleware rewrites unknown public pages to /_not-found, and that rewritten request passes through the
// middleware again: it must not be treated as a private route (that would redirect to /login instead of a 404).
const PUBLIC_EXACT = ['/', '/_not-found'];
const GUEST_ONLY = ['/login', '/register'];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_EXACT.includes(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));
}

export function isGuestOnlyPath(pathname: string): boolean {
  return GUEST_ONLY.includes(pathname);
}

const NEXT_BASE = 'http://next.invalid';

function hasUnsafeNextChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || value[i] === '\\') return true;
  }
  return false;
}

export function safeNextPath(value: string | null | undefined, fallback = '/workspaces'): string {
  if (!value || !value.startsWith('/') || hasUnsafeNextChars(value)) return fallback;
  let url: URL;
  try {
    url = new URL(value, NEXT_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== NEXT_BASE) return fallback;
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (path.startsWith('//')) return fallback;
  if (GUEST_ONLY.some((guest) => url.pathname === guest)) return fallback;
  return path;
}

const PUBLIC_PAGE = /^\/p\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidPublicPagePath(pathname: string): boolean {
  return !pathname.startsWith('/p/') || (pathname.length <= 130 && PUBLIC_PAGE.test(pathname));
}

/** The slug of a `/p/<slug>` page path, or null for any other public path. */
export function publicPageSlug(pathname: string): string | null {
  return PUBLIC_PAGE.test(pathname) ? pathname.slice('/p/'.length) : null;
}
