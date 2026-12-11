import { describe, expect, it } from 'vitest';
import { sanitizeBlocks, sanitizeText, sanitizeUrl } from '../../src/modules/documents/content/sanitize.js';
import { sanitizeCommentBody } from '../../src/modules/comments/comments.service.js';

describe('block sanitizer', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['mailto:team@example.com', 'mailto:team@example.com'],
    ['javascript:alert(1)', undefined],
    ['JaVaScRiPt:alert(1)', undefined],
    ['data:text/html;base64,PHNjcmlwdD4=', undefined],
    ['vbscript:msgbox', undefined],
    ['/relative/path', undefined],
    [42, undefined],
  ])('sanitizeUrl(%j) → %j', (input, expected) => {
    expect(sanitizeUrl(input)).toBe(expected);
  });

  it('strips control and bidi override characters from text', () => {
    expect(sanitizeText('a\u0000b‮c​d⁦e\nf\tg')).toBe('abcde\nf\tg');
  });

  it('drops unknown block types, invalid images and malformed runs', () => {
    const blocks = sanitizeBlocks([
      { type: 'script', content: 'alert(1)' },
      { type: 'html', html: '<img src=x onerror=alert(1)>' },
      { type: 'image', attachmentId: 'not-a-uuid' },
      { type: 'paragraph', id: '<bad id>', content: [{ text: '' }, { text: 'ok', marks: ['bold', 'blink'], href: 'javascript:x' }, 7] },
      { type: 'heading', level: 9, content: [{ text: 'H' }] },
      { type: 'codeBlock', language: 'js;rm -rf', code: '<script>alert(1)</script>' },
    ]);

    expect(blocks).toEqual([
      { id: 'b3', type: 'paragraph', content: [{ text: 'ok', marks: ['bold'] }] },
      { id: 'b4', type: 'heading', level: 2, content: [{ text: 'H' }] },
      { id: 'b5', type: 'codeBlock', language: null, code: '<script>alert(1)</script>' },
    ]);
  });

  it('returns an empty list for non-array input', () => {
    expect(sanitizeBlocks({ type: 'paragraph' })).toEqual([]);
    expect(sanitizeBlocks(null)).toEqual([]);
  });
});

describe('comment sanitizer', () => {
  it('removes markup and scripts but keeps text', () => {
    expect(sanitizeCommentBody('<script>alert(1)</script><b>hi</b> <img src=x onerror=alert(1)>there')).toBe('hi there');
  });
});
