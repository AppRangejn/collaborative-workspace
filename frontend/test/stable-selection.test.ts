import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Collaboration from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { BlockId } from '@/components/editor/block-id';
import { StableSelection } from '@/components/editor/stable-selection';

// Lets one test make the position conversion used by StableSelection throw, to simulate a stale mapping.
const failCapture = vi.hoisted(() => ({ on: false, calls: 0 }));
vi.mock('@tiptap/y-tiptap', async (importOriginal) => {
  const original = await importOriginal<typeof import('@tiptap/y-tiptap')>();
  return {
    ...original,
    absolutePositionToRelativePosition: (...args: Parameters<typeof original.absolutePositionToRelativePosition>) => {
      failCapture.calls++;
      if (failCapture.on) throw new Error('unexpected case');
      return original.absolutePositionToRelativePosition(...args);
    },
  };
});

const editors: Editor[] = [];

/** Two editors on two Y.Docs that exchange updates, like two browsers on one page. */
function pair(content: string) {
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  docA.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(docB, update, 'remote');
  });
  docB.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(docA, update, 'remote');
  });
  const make = (doc: Y.Doc, withStable: boolean) => {
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ undoRedo: false }),
        TaskList,
        TaskItem.configure({ nested: true }),
        BlockId,
        Collaboration.configure({ document: doc, field: 'content' }),
        ...(withStable ? [StableSelection] : []),
      ],
    });
    editors.push(editor);
    return editor;
  };
  const a = make(docA, true);
  const b = make(docB, false);
  b.commands.setContent(content);
  return { a, b, docA };
}

/** Position right after the first occurrence of `text` in the editor. */
function after(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found !== -1 || !node.isText) return;
    const index = node.text!.indexOf(text);
    if (index !== -1) found = pos + index + text.length;
  });
  if (found === -1) throw new Error(`"${text}" not found`);
  return found;
}

afterEach(() => {
  failCapture.on = false;
  failCapture.calls = 0;
  editors.splice(0).forEach((editor) => editor.destroy());
});

describe('StableSelection', () => {
  // The list and empty-paragraph cases are regression guards: since the plugin now acts there too, they check that
  // its result is right. y-tiptap's own recovery already handles these two scenarios, so they also pass without it.
  it('keeps the caret in place when a collaborator types before it in the same top-level paragraph', () => {
    const { a, b } = pair('<p>hello world</p>');
    a.commands.setTextSelection(after(a, 'hello wor'));

    b.commands.insertContentAt(after(b, 'he'), 'XYZ');

    expect(a.state.selection.head).toBe(after(a, 'heXYZllo wor'));
  });

  it('keeps the caret inside a task item when a collaborator types before it in the same item', () => {
    const { a, b } = pair('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>hello world</p></li></ul>');
    a.commands.setTextSelection(after(a, 'hello wor'));

    b.commands.insertContentAt(after(b, 'he'), 'XYZ');

    expect(a.state.doc.textContent).toBe('heXYZllo world');
    expect(a.state.selection.head).toBe(after(a, 'heXYZllo wor'));
  });

  it('keeps the caret in an empty paragraph when a collaborator edits a paragraph above', () => {
    const { a, b } = pair('<p>first</p><p></p>');
    const emptyStart = a.state.doc.child(0).nodeSize + 1;
    a.commands.setTextSelection(emptyStart);

    b.commands.insertContentAt(after(b, 'first'), ' line');

    const expected = a.state.doc.child(0).nodeSize + 1;
    expect(a.state.selection.head).toBe(expected);
    expect(a.state.selection.$head.parent.content.size).toBe(0);
  });

  it('does not wedge the Y.Doc when capturing the selection throws', () => {
    const { a, b, docA } = pair('<p>one</p>');
    a.commands.setTextSelection(after(a, 'one'));
    failCapture.on = true;

    b.commands.insertContentAt(after(b, 'one'), ' two');
    failCapture.on = false;
    a.commands.insertContentAt(after(a, 'two'), ' three');

    // A transaction left open would stop both further local writes and syncing.
    expect((docA as unknown as { _transaction: unknown })._transaction).toBeNull();
    expect(b.state.doc.textContent).toBe('one two three');
  });

  it('does not capture the selection for local edits', () => {
    const { a, b } = pair('<p>one</p>');
    a.commands.setTextSelection(after(a, 'one'));
    failCapture.calls = 0;

    a.commands.insertContent(' two');
    a.commands.setTextSelection(1);
    expect(failCapture.calls).toBe(0);

    b.commands.insertContentAt(after(b, 'two'), ' three');
    expect(failCapture.calls).toBeGreaterThan(0);
  });
});
