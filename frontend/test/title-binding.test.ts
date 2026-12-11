import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { applyTextChange } from '@/components/editor/title-binding';

describe('applyTextChange', () => {
  it('applies a minimal edit so concurrent title edits merge', () => {
    const a = new Y.Doc();
    a.getText('title').insert(0, 'Roadmap');
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    applyTextChange(a.getText('title'), 'Roadmap 2027');
    applyTextChange(b.getText('title'), 'Q1 Roadmap');

    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(a.getText('title').toJSON()).toBe('Q1 Roadmap 2027');
    expect(b.getText('title').toJSON()).toBe('Q1 Roadmap 2027');
  });

  it('does nothing when the value is unchanged', () => {
    const doc = new Y.Doc();
    doc.getText('title').insert(0, 'Same');
    let updates = 0;
    doc.on('update', () => updates++);
    applyTextChange(doc.getText('title'), 'Same');
    expect(updates).toBe(0);
  });
});
