import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidCorrelationId, resolveCorrelationId } from '@/lib/auth/correlation-id';
import { middleware } from '@/middleware';

const UUID = '0193f1a2-7b3c-7d4e-8f90-123456789abc';

describe('x-correlation-id from the client', () => {
  it('keeps only well-formed UUIDs', () => {
    expect(isValidCorrelationId(UUID)).toBe(true);
    expect(resolveCorrelationId(UUID.toUpperCase())).toBe(UUID);
    for (const value of [null, '', 'abc', `${UUID}\nforged-log-line`, `${UUID}x`, 'x'.repeat(128)]) {
      const resolved = resolveCorrelationId(value);
      expect(isValidCorrelationId(resolved)).toBe(true);
      expect(resolved).not.toBe(value);
    }
  });

  describe('edge middleware', () => {
    beforeEach(() => vi.stubEnv('JWT_PUBLIC_KEY', 'MCowBQYDK2VwAyEAbSE5mAoYqRIBqkkytVisWMHQ6UDbdm21jP10mxcVMrs='));
    afterEach(() => vi.unstubAllEnvs());

    const forwarded = async (header?: string) => {
      const request = new NextRequest('http://localhost:3000/', { headers: header ? { 'x-correlation-id': header } : {} });
      const response = await middleware(request);
      return response.headers.get('x-middleware-request-x-correlation-id');
    };

    it('passes a valid id through to server code', async () => {
      await expect(forwarded(UUID)).resolves.toBe(UUID);
    });

    it('replaces an invalid or missing id with a fresh UUID', async () => {
      for (const header of ['not-a-uuid', undefined]) {
        const id = await forwarded(header);
        expect(isValidCorrelationId(id)).toBe(true);
        expect(id).not.toBe(header);
      }
    });
  });
});
