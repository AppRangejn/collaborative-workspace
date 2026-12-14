import * as Y from 'yjs';
import { CONTENT_LIMITS, YDOC_FIELDS } from '../../../constants/index.js';
import { Block, DocumentContent, InlineMark, ListItem, TaskItem, TextRun } from './block.types.js';
import { sanitizeBlocks, sanitizeText } from './sanitize.js';

type DeltaOp = { insert?: unknown; attributes?: Record<string, unknown> };

export const MAX_EXTRACT_DEPTH = 16;

const MARK_ATTRIBUTES: Readonly<Record<string, InlineMark>> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strike',
  underline: 'underline',
  code: 'code',
};

function runsFromText(text: Y.XmlText): TextRun[] {
  const runs: TextRun[] = [];
  for (const op of text.toDelta() as DeltaOp[]) {
    if (typeof op.insert !== 'string') continue;
    const attributes = op.attributes ?? {};
    const marks = Object.keys(attributes)
      .map((key) => MARK_ATTRIBUTES[key])
      .filter((mark): mark is InlineMark => mark !== undefined);
    const link = attributes.link as { href?: unknown } | undefined;
    runs.push({
      text: op.insert,
      ...(marks.length > 0 && { marks }),
      ...(typeof link?.href === 'string' && { href: link.href }),
    });
  }
  return runs;
}

function inlineRuns(element: Y.XmlElement | Y.XmlFragment): TextRun[] {
  const runs: TextRun[] = [];
  for (const child of element.toArray()) {
    if (child instanceof Y.XmlText) runs.push(...runsFromText(child));
    else if (child instanceof Y.XmlElement && child.nodeName === 'hardBreak') runs.push({ text: '\n' });
  }
  return runs;
}

function plainText(node: Y.XmlElement | Y.XmlText, depth = 0): string {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as DeltaOp[]).map((op) => (typeof op.insert === 'string' ? op.insert : '')).join('');
  }
  if (depth >= MAX_EXTRACT_DEPTH) return '';
  return node
    .toArray()
    .map((child) => (child instanceof Y.XmlElement || child instanceof Y.XmlText ? plainText(child, depth + 1) : ''))
    .join('');
}

function itemRuns(item: Y.XmlElement): TextRun[] {
  const paragraph = item.toArray().find((c) => c instanceof Y.XmlElement && c.nodeName === 'paragraph');
  return paragraph instanceof Y.XmlElement ? inlineRuns(paragraph) : [];
}

function collectListItems(list: Y.XmlElement, depth: number, out: ListItem[]): void {
  if (depth >= MAX_EXTRACT_DEPTH) return;
  for (const item of list.toArray()) {
    if (!(item instanceof Y.XmlElement)) continue;
    out.push({ depth, content: itemRuns(item) });
    for (const nested of item.toArray()) {
      if (nested instanceof Y.XmlElement && (nested.nodeName === 'bulletList' || nested.nodeName === 'orderedList')) {
        collectListItems(nested, depth + 1, out);
      }
    }
  }
}

function collectTaskItems(list: Y.XmlElement, depth: number, out: TaskItem[]): void {
  if (depth >= MAX_EXTRACT_DEPTH) return;
  for (const item of list.toArray()) {
    if (!(item instanceof Y.XmlElement)) continue;
    const checked = item.getAttribute('checked') as unknown;
    out.push({ depth, checked: checked === true || checked === 'true', content: itemRuns(item) });
    for (const nested of item.toArray()) {
      if (nested instanceof Y.XmlElement && nested.nodeName === 'taskList') collectTaskItems(nested, depth + 1, out);
    }
  }
}

function toBlock(node: Y.XmlElement, index: number): unknown {
  const id = node.getAttribute('blockId') ?? `b${index}`;
  switch (node.nodeName) {
    case 'paragraph':
      return { id, type: 'paragraph', content: inlineRuns(node) };
    case 'heading':
      return { id, type: 'heading', level: Number(node.getAttribute('level') ?? 2), content: inlineRuns(node) };
    case 'bulletList':
    case 'orderedList': {
      const items: ListItem[] = [];
      collectListItems(node, 0, items);
      return { id, type: 'bulletList', items };
    }
    case 'taskList': {
      const items: TaskItem[] = [];
      collectTaskItems(node, 0, items);
      return { id, type: 'taskList', items };
    }
    case 'codeBlock':
      return { id, type: 'codeBlock', language: node.getAttribute('language') ?? null, code: plainText(node) };
    case 'image':
      return { id, type: 'image', attachmentId: node.getAttribute('attachmentId'), alt: node.getAttribute('alt') ?? '' };
    default:
      return { id, type: 'paragraph', content: [{ text: plainText(node) }] };
  }
}

const runsText = (runs: TextRun[]): string => runs.map((r) => r.text).join('');

export function blocksToText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
        case 'heading':
          return runsText(block.content);
        case 'bulletList':
        case 'taskList':
          return block.items.map((item) => runsText(item.content)).join('\n');
        case 'codeBlock':
          return block.code;
        case 'image':
          return block.alt;
      }
    })
    .filter((text) => text.trim().length > 0)
    .join('\n');
}

export function summarize(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= CONTENT_LIMITS.DESCRIPTION_MAX) return collapsed;
  return `${collapsed.slice(0, CONTENT_LIMITS.DESCRIPTION_MAX - 1).trimEnd()}…`;
}

export function extractDocumentContent(doc: Y.Doc): DocumentContent {
  const fragment = doc.getXmlFragment(YDOC_FIELDS.CONTENT);
  const raw = fragment
    .toArray()
    .map((node, index) => (node instanceof Y.XmlElement ? toBlock(node, index) : null))
    .filter((block) => block !== null);
  const blocks = sanitizeBlocks(raw);
  const title = sanitizeText(doc.getText(YDOC_FIELDS.TITLE).toJSON(), CONTENT_LIMITS.TITLE_MAX)
    .replace(/\s+/g, ' ')
    .trim();
  const text = blocksToText(blocks);
  return { title, blocks, text, description: summarize(text) };
}

export function docFromState(state: Uint8Array, updates: Uint8Array[] = []): Y.Doc {
  const doc = new Y.Doc({ gc: true });
  if (state.length > 0) Y.applyUpdate(doc, state);
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}
