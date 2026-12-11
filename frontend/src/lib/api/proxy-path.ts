const BLOCKED_PREFIXES = new Set(['auth', 'billing']);
const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const DOT_SEGMENT = /^\.+$/;

export function isAllowedProxyPath(path: string[]): boolean {
  const [first] = path;
  if (!first || BLOCKED_PREFIXES.has(first)) return false;
  return path.every((segment) => SEGMENT.test(segment) && !DOT_SEGMENT.test(segment));
}
