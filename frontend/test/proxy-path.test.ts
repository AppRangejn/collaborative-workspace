import { describe, expect, it } from 'vitest';
import { isAllowedProxyPath } from '@/lib/api/proxy-path';

describe('isAllowedProxyPath', () => {
  it('allows ordinary API paths', () => {
    expect(isAllowedProxyPath(['documents', '0190f3c2-7a1b-7c3d-8e4f-5a6b7c8d9e0f', 'threads'])).toBe(true);
    expect(isAllowedProxyPath(['workspaces', 'abc', 'search'])).toBe(true);
  });

  it('blocks auth and billing endpoints', () => {
    expect(isAllowedProxyPath(['auth', 'refresh'])).toBe(false);
    expect(isAllowedProxyPath(['billing', 'webhook'])).toBe(false);
    expect(isAllowedProxyPath([])).toBe(false);
  });

  it('rejects dot segments that would escape the blocked prefixes after URL normalisation', () => {
    expect(isAllowedProxyPath(['documents', '..', 'auth', 'logout'])).toBe(false);
    expect(isAllowedProxyPath(['x', '.', 'billing'])).toBe(false);
    expect(isAllowedProxyPath(['..', '..', 'metrics'])).toBe(false);
  });

  it('rejects encoded or unusual characters', () => {
    expect(isAllowedProxyPath(['documents', '%2e%2e'])).toBe(false);
    expect(isAllowedProxyPath(['documents', 'a/b'])).toBe(false);
  });
});
