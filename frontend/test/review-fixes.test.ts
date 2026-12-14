import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAttachmentId } from '@/components/editor/attachment-image';
import { middleware } from '@/middleware';

describe('attachment ids from the shared document', () => {
  it('accepts only UUIDs, so a crafted id cannot point the image at another same-origin path', () => {
    expect(isAttachmentId('0193f1a2-7b3c-7d4e-8f90-123456789abc')).toBe(true);
    expect(isAttachmentId('../proxy/notifications/read-all')).toBe(false);
    expect(isAttachmentId('0193f1a2-7b3c-7d4e-8f90-123456789abc?x=1')).toBe(false);
    expect(isAttachmentId(42)).toBe(false);
  });
});

describe('edge middleware configuration', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('fails loudly when JWT_ACCESS_SECRET is missing instead of signing everyone out', async () => {
    vi.stubEnv('JWT_ACCESS_SECRET', '');
    await expect(middleware(new NextRequest('http://localhost:3000/workspaces'))).rejects.toThrow(/JWT_ACCESS_SECRET/);
  });
});

describe('security headers', () => {
  it('forbids framing and MIME sniffing on every route', async () => {
    const { default: config } = await import('../next.config');
    const rules = (await config.headers?.()) ?? [];
    const all = rules.find((rule) => rule.source === '/:path*');
    const headers = Object.fromEntries((all?.headers ?? []).map((header) => [header.key, header.value]));
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
  });
});
