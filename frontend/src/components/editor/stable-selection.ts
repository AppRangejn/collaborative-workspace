import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
  type ProsemirrorBinding,
} from '@tiptap/y-tiptap';
import type { RelativePosition, Transaction } from 'yjs';

/**
 * Keeps the local cursor where the user left it when a collaborator's edit arrives.
 *
 * y-tiptap already stores the selection as Yjs relative positions in `beforeAllTransactions` and restores it after a
 * remote change (`restoreRelativeSelection`). But when a restored endpoint looks "misresolved" (for example the text
 * of its block changed), it replaces it with a structural heuristic (`findAbsolutePositionAfterStructuralChange`):
 * find the block again by type and attributes and keep the old offset inside it. Our `blockId` attribute makes every
 * top-level block unique, so when a collaborator types before the caret in the same paragraph the heuristic finds that
 * paragraph and puts the caret back at its old offset: the caret jumps and text typed next lands in the wrong order.
 *
 * This extension captures the selection as relative positions at the start of each remote batch of Yjs transactions,
 * and after the remote change re-resolves them. If both ends still land in the block they started in, it overrides
 * y-tiptap's recovered selection with them; otherwise y-tiptap's result stays.
 */

/** One end of the selection: a CRDT-anchored position plus the id of the block it was in. */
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

/**
 * The stable `blockId` of the block containing `pos`, or null when `pos` is not inside a text block.
 *
 * `BlockId` only tags top-level nodes, so for a paragraph nested in a list item or task item the id lives on the
 * enclosing `bulletList` / `taskList`. We therefore walk up from the text block to the nearest ancestor that carries
 * an id. Inside a list this check is coarser (it means "still in the same list"), which is still enough to reject a
 * relative position that resolved into an unrelated block.
 */
function blockIdAt(doc: ProseMirrorNode, pos: number): string | null {
  const $pos = doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  for (let depth = $pos.depth; depth > 0; depth--) {
    const value = $pos.node(depth).attrs.blockId as unknown;
    if (typeof value === 'string') return value;
  }
  return null;
}

/**
 * Converts the current text selection to relative positions (node and other selections are left alone).
 *
 * This runs inside Yjs's `beforeTransaction`, which `Y.transact` emits before its own try/finally. An exception
 * thrown here would leave `doc._transaction` set forever, so every later edit would nest into a transaction that
 * never commits and nothing would sync or save. So, like y-tiptap's own handler, it skips the work while the binding
 * holds content that does not fit the schema (the mapping is not reliable then) and turns any failure into "no
 * capture", which just leaves the selection to y-tiptap's default handling.
 */
function capture(binding: ProsemirrorBinding, state: EditorState): CapturedSelection | null {
  if (binding.invalidContentError !== null) return null;
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  try {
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
  } catch {
    return null;
  }
}

/**
 * Turns a captured endpoint back into a position in the new document. It is only trusted if it still lands in the
 * same block; otherwise (or if y-tiptap cannot map it, for example because its text was deleted) we return null and
 * y-tiptap's default selection handling stays in effect.
 */
function resolve(binding: ProsemirrorBinding, doc: ProseMirrorNode, endpoint: CapturedEndpoint): number | null {
  if (endpoint.blockId === null) return null;
  let pos: number | null;
  try {
    pos = relativePositionToAbsolutePosition(binding.doc, binding.type, endpoint.position, binding.mapping);
  } catch {
    return null;
  }
  if (pos === null || pos < 0 || pos > doc.content.size) return null;
  // A caret in an empty text block has no character to stick to, so y-tiptap anchors the relative position on the
  // block element itself, and it resolves to the boundary just *before* that block. Step inside the block so the
  // caret stays in the empty paragraph instead of being rejected.
  const $pos = doc.resolve(pos);
  const after = $pos.nodeAfter;
  if (!$pos.parent.isTextblock && after !== null && after.isTextblock && after.content.size === 0) pos += 1;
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
          // Capture once per batch of Yjs transactions, before its first transaction changes the document, and
          // forget it afterwards so a stale capture is never applied to a later, unrelated change. Only remote batches
          // are captured: every local edit and selection move is also wrapped in a Yjs transaction, and converting the
          // selection walks the whole Yjs fragment, so doing it for those would cost work on each keystroke for a
          // result appendTransaction never uses. `beforeAllTransactions` carries no transaction, so it only marks the
          // start of a batch; the `beforeTransaction` that Yjs emits right after it tells whether the batch is local.
          let batchStart = false;
          const beforeAll = () => {
            batchStart = true;
          };
          const beforeOne = (transaction: Transaction) => {
            if (!batchStart) return;
            batchStart = false;
            if (!transaction.local) captured = capture(current, view.state);
          };
          const afterAll = () => {
            batchStart = false;
            captured = null;
          };
          current.doc.on('beforeAllTransactions', beforeAll);
          current.doc.on('beforeTransaction', beforeOne);
          current.doc.on('afterAllTransactions', afterAll);
          return {
            destroy: () => {
              current.doc.off('beforeAllTransactions', beforeAll);
              current.doc.off('beforeTransaction', beforeOne);
              current.doc.off('afterAllTransactions', afterAll);
              binding = null;
              captured = null;
            },
          };
        },
        appendTransaction: (transactions, _oldState, newState) => {
          if (!binding || !captured || binding.invalidContentError !== null) return null;
          // Only remote changes: local typing, undo/redo and version-snapshot rendering manage the selection themselves.
          const remote = transactions.some((tr) => {
            const meta = tr.getMeta(ySyncPluginKey) as SyncMeta | undefined;
            return meta?.isChangeOrigin === true && meta.isUndoRedoOperation === false && meta.snapshot === undefined && meta.prevSnapshot === undefined;
          });
          if (!remote) return null;
          const anchor = resolve(binding, newState.doc, captured.anchor);
          const head = resolve(binding, newState.doc, captured.head);
          if (anchor === null || head === null) return null;
          if (newState.selection.anchor === anchor && newState.selection.head === head) return null;
          // Not an edit of the user's: keep it out of the undo history.
          return newState.tr
            .setSelection(TextSelection.create(newState.doc, anchor, head))
            .setMeta('addToHistory', false);
        },
      }),
    ];
  },
});
