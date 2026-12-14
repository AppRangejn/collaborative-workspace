import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { YDOC_FIELDS } from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

const failure = vi.hoisted(() => ({ enabled: false }));

vi.mock('../../src/modules/documents/content/ydoc-content.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/modules/documents/content/ydoc-content.js')>();
  return {
    ...actual,
    extractDocumentContent: (doc: Y.Doc) => {
      if (failure.enabled) throw new RangeError('Maximum call stack size exceeded');
      return actual.extractDocumentContent(doc);
    },
  };
});

const { CrdtStoreService } = await import('../../src/modules/collab-gateway/persistence/crdt-store.service.js');

function paragraphUpdate(doc: Y.Doc, text: string): Uint8Array {
  const before = Y.encodeStateVector(doc);
  const paragraph = new Y.XmlElement('paragraph');
  const xmlText = new Y.XmlText();
  xmlText.insert(0, text);
  paragraph.insert(0, [xmlText]);
  doc.getXmlFragment(YDOC_FIELDS.CONTENT).push([paragraph]);
  return Y.encodeStateAsUpdate(doc, before);
}

describe('CrdtStoreService when the projection cannot be built', () => {
  it('still stores the raw update, keeps the old projection and recovers on the next flush', async () => {
    const db = fakeDatabase({
      document: new FakeTable([['id']]),
      documentState: new FakeTable([['documentId']]),
      documentUpdate: new FakeTable([['documentId', 'updateHash']]),
    });
    db.document.insert({ id: 'doc-1', workspaceId: 'ws-1', title: '', contentText: 'old', contentVersion: 3 });
    const store = new CrdtStoreService(db as unknown as PrismaService, {
      persistDebounceMs: 0,
      compactionThreshold: 100,
      snapshotIntervalMs: 0,
      flushConcurrency: 5,
    });
    const doc = new Y.Doc();

    failure.enabled = true;
    const poisoned = await store.persist('doc-1', paragraphUpdate(doc, 'poison'), 'user-1');
    expect(poisoned).toMatchObject({ stored: true, contentVersion: 3, titleChanged: false });
    expect(db.documentUpdate.rows).toHaveLength(1);
    expect(db.document.rows[0]).toMatchObject({ contentText: 'old', lastEditedById: 'user-1' });

    failure.enabled = false;
    const next = await store.persist('doc-1', paragraphUpdate(doc, 'after'), 'user-2');
    expect(next).toMatchObject({ stored: true, contentVersion: 4 });
    expect(db.document.rows[0]!.contentText).toBe('poison\nafter');
  });
});
