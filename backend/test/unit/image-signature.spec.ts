import { describe, expect, it } from 'vitest';
import { matchesImageSignature } from '../../src/modules/documents/content/image-signature.js';

const bytes = (...values: (number | string)[]): Uint8Array =>
  new Uint8Array(values.flatMap((value) => (typeof value === 'string' ? Array.from(Buffer.from(value, 'latin1')) : [value])));

describe('image signature check', () => {
  it.each([
    ['image/png', bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0)],
    ['image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0)],
    ['image/gif', bytes('GIF89a')],
    ['image/webp', bytes('RIFF', 0, 0, 0, 0, 'WEBP')],
  ])('accepts a real %s header', (mime, header) => {
    expect(matchesImageSignature(mime, header)).toBe(true);
  });

  it.each([
    ['HTML declared as PNG', 'image/png', bytes('<html><script>')],
    ['SVG declared as JPEG', 'image/jpeg', bytes('<svg xmlns=')],
    ['PNG declared as GIF', 'image/gif', bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a)],
    ['an empty object', 'image/webp', bytes()],
    ['an unsupported type', 'image/svg+xml', bytes('<svg')],
  ])('rejects %s', (_, mime, header) => {
    expect(matchesImageSignature(mime, header)).toBe(false);
  });
});
