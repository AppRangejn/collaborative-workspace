const PUBLIC_PREFIXES = ['/p/', '/api/revalidate', '/api/public/'];
const GUEST_ONLY = ['/login', '/register'];

export function isPublicPath(pathname: string): boolean {
  return pathname === '/' || PUBLIC_PREFIXES.some((prefix) => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));
}

export function isGuestOnlyPath(pathname: string): boolean {
  return GUEST_ONLY.includes(pathname);
}

export function safeNextPath(value: string | null | undefined, fallback = '/workspaces'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
  if (GUEST_ONLY.some((path) => value === path || value.startsWith(`${path}?`))) return fallback;
  return value;
}

const PUBLIC_PAGE = /^\/p\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidPublicPagePath(pathname: string): boolean {
  return !pathname.startsWith('/p/') || (pathname.length <= 130 && PUBLIC_PAGE.test(pathname));
}
