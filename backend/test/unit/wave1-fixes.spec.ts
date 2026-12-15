import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { isValidCorrelationId, resolveCorrelationId } from '../../src/common/utils/correlation-id.util.js';
import { sanitizeCommentBody } from '../../src/modules/comments/comments.service.js';

describe('comment bodies are stored as plain text', () => {
  it('keeps ampersands, angle brackets and quotes as typed instead of HTML entities', () => {
    expect(sanitizeCommentBody('Tom & Jerry: a < b > c, "quoted" it\'s')).toBe('Tom & Jerry: a < b > c, "quoted" it\'s');
    expect(sanitizeCommentBody('1 < 2 and 3 > 2')).toBe('1 < 2 and 3 > 2');
  });

  it('still drops markup and scripts', () => {
    expect(sanitizeCommentBody('<script>alert(1)</script><b>hi</b> <img src=x onerror=alert(1)>there')).toBe('hi there');
  });

  it('decodes once, so a literal entity the author typed is not turned into markup', () => {
    expect(sanitizeCommentBody('write &amp;lt; for <')).toBe('write &lt; for <');
  });
});

describe('x-correlation-id on the API', () => {
  const resolve = (header?: string) => {
    const req = { headers: header === undefined ? {} : { 'x-correlation-id': header } } as unknown as IncomingMessage;
    const headers: Record<string, string> = {};
    const res = { headersSent: false, setHeader: (name: string, value: string) => (headers[name] = value) } as unknown as ServerResponse;
    return { id: resolveCorrelationId(req, res), req, headers };
  };

  it('accepts a UUID from the client and echoes it back', () => {
    const uuid = '0193f1a2-7b3c-7d4e-8f90-123456789abc';
    const { id, req, headers } = resolve(uuid);
    expect(id).toBe(uuid);
    expect(req.headers['x-correlation-id']).toBe(uuid);
    expect(headers['x-correlation-id']).toBe(uuid);
  });

  it('replaces anything that is not a UUID', () => {
    for (const header of [undefined, '', 'request-1', 'x'.repeat(100), '0193f1a2-7b3c-7d4e-8f90-123456789abc\nforged']) {
      const { id } = resolve(header);
      expect(isValidCorrelationId(id)).toBe(true);
      expect(id).not.toBe(header);
    }
  });
});
