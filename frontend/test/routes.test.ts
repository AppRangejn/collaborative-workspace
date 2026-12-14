import { describe, expect, it } from 'vitest';
import { isGuestOnlyPath, isPublicPath, isValidPublicPagePath, safeNextPath } from '@/lib/auth/routes';

describe('route rules used by the edge middleware', () => {
  it.each([
    ['/w/1/d/2', '/w/1/d/2'],
    ['/billing/checkout/cs_1?x=1', '/billing/checkout/cs_1?x=1'],
    ['//evil.example', '/workspaces'],
    ['/\\evil.example', '/workspaces'],
    ['https://evil.example', '/workspaces'],
    ['/login', '/workspaces'],
    ['/login?next=/x', '/workspaces'],
    [null, '/workspaces'],
    ['/\t/evil.example', '/workspaces'],
    ['/\n/evil.example', '/workspaces'],
    ['/\r\\evil.example', '/workspaces'],
    ['/%09/evil.example', '/%09/evil.example'],
    ['/w/../login', '/workspaces'],
    ['/./w/1', '/w/1'],
  ])('safeNextPath(%j) → %j', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it('never resolves to another origin, whatever the browser strips from the value', () => {
    const inputs = ['/\t/evil.example', '/\n\n/evil.example', '/\u0000/evil.example', '/ /evil.example', '/%2F/evil.example', '/%5C/evil.example'];
    for (const input of inputs) {
      const target = new URL(safeNextPath(input), 'https://docs.example');
      expect(target.origin).toBe('https://docs.example');
    }
  });

  it('treats published pages and the revalidation webhook as public', () => {
    expect(isPublicPath('/p/release-notes-a1b2c3')).toBe(true);
    expect(isPublicPath('/api/revalidate')).toBe(true);
    expect(isPublicPath('/api/public/pages/x/attachments/y')).toBe(true);
    expect(isPublicPath('/workspaces')).toBe(false);
    expect(isPublicPath('/api/proxy/workspaces')).toBe(false);
    expect(isPublicPath('/pricing')).toBe(false);
  });

  it('marks sign-in pages as guest only', () => {
    expect(isGuestOnlyPath('/login')).toBe(true);
    expect(isGuestOnlyPath('/register')).toBe(true);
    expect(isGuestOnlyPath('/workspaces')).toBe(false);
  });

  it('rejects malformed public page slugs before rendering', () => {
    expect(isValidPublicPagePath('/p/release-notes-a1b2c3')).toBe(true);
    expect(isValidPublicPagePath('/p/BAD..slug')).toBe(false);
    expect(isValidPublicPagePath('/p/a/b')).toBe(false);
    expect(isValidPublicPagePath('/workspaces')).toBe(true);
  });
});
