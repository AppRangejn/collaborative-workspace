import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import type { RelativePosition } from 'yjs';

interface CapturedEndpoint {
  position: RelativePosition;
  blockId: string | null;
}

interface CapturedSelection {
  anchor: CapturedEndpoint;
  head: CapturedEndpoint;
}

interface SyncMeta {
  isChangeOrigin?: boolean;
  isUndoRedoOperation?: boolean;
  snapshot?: unknown;
  prevSnapshot?: unknown;
}

function blockIdAt(doc: ProseMirrorNode, pos: number): string | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  const value = $pos.parent.attrs.blockId as unknown;
  return typeof value === 'string' ? value : null;
}

function capture(binding: ProsemirrorBinding, state: EditorState): CapturedSelection | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  return {
    anchor: {
      position: absolutePositionToRelativePosition(selection.anchor, binding.type, binding.mapping),
      blockId: blockIdAt(state.doc, selection.anchor),
    },
    head: {
      position: absolutePositionToRelativePosition(selection.head, binding.type, binding.mapping),
      blockId: blockIdAt(state.doc, selection.head),
    },
  };
}

function resolve(binding: ProsemirrorBinding, doc: ProseMirrorNode, endpoint: CapturedEndpoint): number | null {
  if (endpoint.blockId === null) return null;
  const pos = relativePositionToAbsolutePosition(binding.doc, binding.type, endpoint.position, binding.mapping);
  if (pos === null || pos < 0 || pos > doc.content.size) return null;
  return blockIdAt(doc, pos) === endpoint.blockId ? pos : null;
}

export const StableSelection = Extension.create({
  name: 'stableSelection',

  addProseMirrorPlugins() {
    let captured: CapturedSelection | null = null;
    let binding: ProsemirrorBinding | null = null;

    return [
      new Plugin({
        key: new PluginKey('stableSelection'),
        view: (view) => {
          const current = ySyncPluginKey.getState(view.state)?.binding ?? null;
          if (!current) return {};
          binding = current;
          const before = () => {
            if (captured === null) captured = capture(current, view.state);
          };
          const after = () => {
            captured = null;
          };
          current.doc.on('beforeAllTransactions', before);
          current.doc.on('afterAllTransactions', after);
          return {
            destroy: () => {
              current.doc.off('beforeAllTransactions', before);
              current.doc.off('afterAllTransactions', after);
              binding = null;
              captured = null;
            },
          };
        },
        appendTransaction: (transactions, _oldState, newState) => {
          if (!binding || !captured) return null;
          const remote = transactions.some((tr) => {
            const meta = tr.getMeta(ySyncPluginKey) as SyncMeta | undefined;
            return meta?.isChangeOrigin === true && meta.isUndoRedoOperation === false && meta.snapshot === undefined && meta.prevSnapshot === undefined;
          });
          if (!remote) return null;
          const anchor = resolve(binding, newState.doc, captured.anchor);
          const head = resolve(binding, newState.doc, captured.head);
          if (anchor === null || head === null) return null;
          if (newState.selection.anchor === anchor && newState.selection.head === head) return null;
          return newState.tr
            .setSelection(TextSelection.create(newState.doc, anchor, head))
            .setMeta('addToHistory', false);
        },
      }),
    ];
  },
});
