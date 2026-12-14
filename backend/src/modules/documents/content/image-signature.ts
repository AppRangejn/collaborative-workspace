import type { AttachmentMimeType } from '../../../constants/index.js';

export const IMAGE_SIGNATURE_BYTES = 12;

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((value, index) => bytes[offset + index] === value);

const ascii = (text: string): number[] => Array.from(Buffer.from(text, 'latin1'));

const SIGNATURES: Readonly<Record<AttachmentMimeType, (bytes: Uint8Array) => boolean>> = {
  'image/png': (bytes) => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff]),
  'image/gif': (bytes) => startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a')),
  'image/webp': (bytes) => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8),
};

export function matchesImageSignature(mimeType: string, bytes: Uint8Array): boolean {
  const check = SIGNATURES[mimeType as AttachmentMimeType] as ((bytes: Uint8Array) => boolean) | undefined;
  return check !== undefined && check(bytes);
}
