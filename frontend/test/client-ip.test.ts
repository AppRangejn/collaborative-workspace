// @vitest-environment node
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { clientIp } = require('../server/client-ip.cjs') as {
  clientIp: (forwardedFor: string | string[] | undefined, remoteAddress: string | undefined, hops: number) => string;
};

describe('client IP seen by Next.js (server/client-ip.cjs)', () => {
  it('ignores a client-supplied X-Forwarded-For when Next.js is exposed directly', () => {
    expect(clientIp('1.2.3.4', '203.0.113.7', 0)).toBe('203.0.113.7');
    expect(clientIp(undefined, '203.0.113.7', 0)).toBe('203.0.113.7');
  });

  it('behind one trusted proxy, takes the address that proxy appended', () => {
    expect(clientIp('1.2.3.4, 198.51.100.9', '10.0.0.2', 1)).toBe('198.51.100.9');
    expect(clientIp(['1.2.3.4', '198.51.100.9'], '10.0.0.2', 1)).toBe('198.51.100.9');
  });

  it('never walks past the start of the chain', () => {
    expect(clientIp('', '10.0.0.2', 3)).toBe('10.0.0.2');
    expect(clientIp('198.51.100.9', '10.0.0.2', 5)).toBe('198.51.100.9');
  });
});
