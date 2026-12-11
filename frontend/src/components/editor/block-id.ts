import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export const BLOCK_TYPES = ['paragraph', 'heading', 'bulletList', 'taskList', 'codeBlock', 'image'] as const;
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function createBlockId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `b_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export const BlockId = Extension.create({
  name: 'blockId',

  addGlobalAttributes() {
    return [
      {
        types: [...BLOCK_TYPES],
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.getAttribute('data-block-id'),
            renderHTML: (attributes) =>
              typeof attributes.blockId === 'string' ? { 'data-block-id': attributes.blockId } : {},
          },
        },
      },
    ];
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('blockId'),
        appendTransaction: (transactions, _oldState, newState) => {
          if (!editor.isEditable) return null;
          if (!transactions.some((tr) => tr.docChanged && !tr.getMeta('y-sync$'))) return null;
          const seen = new Set<string>();
          const tr = newState.tr;
          let changed = false;
          newState.doc.forEach((node, offset) => {
            if (!(BLOCK_TYPES as readonly string[]).includes(node.type.name)) return;
            const current = node.attrs.blockId as unknown;
            if (typeof current === 'string' && BLOCK_ID.test(current) && !seen.has(current)) {
              seen.add(current);
              return;
            }
            const next = createBlockId();
            seen.add(next);
            tr.setNodeAttribute(offset, 'blockId', next);
            changed = true;
          });
          return changed ? tr.setMeta('addToHistory', false) : null;
        },
      }),
    ];
  },
});
