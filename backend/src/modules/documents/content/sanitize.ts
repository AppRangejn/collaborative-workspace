import { ALLOWED_LINK_PROTOCOLS, CONTENT_LIMITS } from '../../../constants/index.js';
import { Block, INLINE_MARKS, InlineMark, ListItem, TaskItem, TextRun } from './block.types.js';

const INVISIBLE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x7f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];

const isInvisible = (code: number): boolean => INVISIBLE_RANGES.some(([from, to]) => code >= from && code <= to);

const stripInvisible = (value: string): string => {
  let result = '';
  for (const char of value) {
    if (!isInvisible(char.codePointAt(0) ?? 0)) result += char;
  }
  return result;
};
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGE = /^[a-z0-9+#.-]{1,32}$/i;
const MAX_DEPTH = 5;
const MAX_TEXT_LENGTH = 100_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function sanitizeText(value: unknown, max = MAX_TEXT_LENGTH): string {
  if (typeof value !== 'string') return '';
  return stripInvisible(value).slice(0, max);
}

export function sanitizeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > CONTENT_LIMITS.URL_MAX) return undefined;
  try {
    const url = new URL(value.trim());
    return (ALLOWED_LINK_PROTOCOLS as readonly string[]).includes(url.protocol) ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizeBlockId(value: unknown, fallback: string): string {
  return typeof value === 'string' && BLOCK_ID.test(value) ? value : fallback;
}

export function sanitizeLanguage(value: unknown): string | null {
  return typeof value === 'string' && LANGUAGE.test(value) ? value.toLowerCase() : null;
}

export function sanitizeAttachmentId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

export function sanitizeMarks(value: unknown): InlineMark[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const marks = INLINE_MARKS.filter((mark) => value.includes(mark));
  return marks.length > 0 ? marks : undefined;
}

export function sanitizeRun(value: unknown): TextRun | null {
  if (!isRecord(value)) return null;
  const text = sanitizeText(value.text);
  if (text.length === 0) return null;
  const marks = sanitizeMarks(value.marks);
  const href = sanitizeUrl(value.href);
  return { text, ...(marks && { marks }), ...(href && { href }) };
}

export function sanitizeRuns(value: unknown): TextRun[] {
  if (!Array.isArray(value)) return [];
  return value.map(sanitizeRun).filter((run): run is TextRun => run !== null);
}

const clampDepth = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) ? Math.min(Math.max(value, 0), MAX_DEPTH) : 0;

function sanitizeListItems(value: unknown): ListItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((item) => ({ depth: clampDepth(item.depth), content: sanitizeRuns(item.content) }));
}

function sanitizeTaskItems(value: unknown): TaskItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((item) => ({
    depth: clampDepth(item.depth),
    checked: item.checked === true,
    content: sanitizeRuns(item.content),
  }));
}

export function sanitizeBlock(value: unknown, index: number): Block | null {
  if (!isRecord(value)) return null;
  const id = sanitizeBlockId(value.id, `b${index}`);

  switch (value.type) {
    case 'paragraph':
      return { id, type: 'paragraph', content: sanitizeRuns(value.content) };
    case 'heading': {
      const level = value.level === 1 || value.level === 2 || value.level === 3 ? value.level : 2;
      return { id, type: 'heading', level, content: sanitizeRuns(value.content) };
    }
    case 'bulletList':
      return { id, type: 'bulletList', items: sanitizeListItems(value.items) };
    case 'taskList':
      return { id, type: 'taskList', items: sanitizeTaskItems(value.items) };
    case 'codeBlock':
      return { id, type: 'codeBlock', language: sanitizeLanguage(value.language), code: sanitizeText(value.code) };
    case 'image': {
      const attachmentId = sanitizeAttachmentId(value.attachmentId);
      if (!attachmentId) return null;
      return { id, type: 'image', attachmentId, alt: sanitizeText(value.alt, CONTENT_LIMITS.ALT_MAX) };
    }
    default:
      return null;
  }
}

export function sanitizeBlocks(value: unknown): Block[] {
  if (!Array.isArray(value)) return [];
  return value.map((block, index) => sanitizeBlock(block, index)).filter((block): block is Block => block !== null);
}
