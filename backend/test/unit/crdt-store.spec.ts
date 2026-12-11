import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { YDOC_FIELDS } from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { extractDocumentContent } from '../../src/modules/documents/content/ydoc-content.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

const DOCUMENT_ID = 'doc-1';

function setup(compactionThreshold = 100) {
  let updateId = 0;
  const db = fakeDatabase({
    document: new FakeTable([['id']]),
    documentState: new FakeTable([['documentId']]),
    documentUpdate: new FakeTable([['documentId', 'updateHash']], () => ({ id: ++updateId })),
  });
  db.document.insert({ id: DOCUMENT_ID, workspaceId: 'ws-1', title: 'Doc', contentVersion: 0 });
  const store = new CrdtStoreService(db as unknown as PrismaService, {
    persistDebounceMs: 0,
    compactionThreshold,
    snapshotIntervalMs: 0,
  });
  return { db, store };
}

function editingSession() {
  const doc = new Y.Doc();
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));
  doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Doc');
  const type = (text: string) => {
    const paragraph = new Y.XmlElement('paragraph');
    const xmlText = new Y.XmlText();
    xmlText.insert(0, text);
    paragraph.insert(0, [xmlText]);
    doc.getXmlFragment(YDOC_FIELDS.CONTENT).push([paragraph]);
  };
  return { doc, updates, type };
}

describe('CrdtStoreService', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  it('persists an update and its projection, bumping the content version', async () => {
    const session = editingSession();
    session.type('first');
    const change = await ctx.store.persist(DOCUMENT_ID, session.updates.at(-1)!, extractDocumentContent(session.doc), 'user-1');

    expect(change).toMatchObject({ stored: true, contentVersion: 1 });
    expect(ctx.db.document.rows[0]).toMatchObject({ contentText: 'first', lastEditedById: 'user-1' });
  });

  it('the same update delivered twice is stored once and does not bump the version again', async () => {
    const session = editingSession();
    session.type('only once');
    const content = extractDocumentContent(session.doc);
    const update = Y.encodeStateAsUpdate(session.doc);

    const first = await ctx.store.persist(DOCUMENT_ID, update, content, 'user-1');
    const second = await ctx.store.persist(DOCUMENT_ID, update, content, 'user-1');

    expect(first.stored).toBe(true);
    expect(second).toMatchObject({ stored: false, contentVersion: first.contentVersion, titleChanged: false });
    expect(ctx.db.documentUpdate.rows).toHaveLength(1);
  });

  it('loading replays the stored log into an equal document', async () => {
    const session = editingSession();
    session.type('a');
    session.type('b');
    for (const update of session.updates) {
      await ctx.store.persist(DOCUMENT_ID, update, extractDocumentContent(session.doc), null);
    }
    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(loaded.pendingUpdates).toBe(session.updates.length);
    expect(loaded.doc.getXmlFragment(YDOC_FIELDS.CONTENT).toJSON()).toBe(session.doc.getXmlFragment(YDOC_FIELDS.CONTENT).toJSON());
  });

  it('compaction folds the log into a single state without changing the document', async () => {
    ctx = setup(3);
    const session = editingSession();
    for (const word of ['one', 'two', 'three', 'four']) session.type(word);
    for (const update of session.updates) {
      await ctx.store.persist(DOCUMENT_ID, update, extractDocumentContent(session.doc), null);
    }

    expect(ctx.db.documentState.rows).toHaveLength(1);
    expect(ctx.db.documentUpdate.rows.length).toBeLessThan(3);
    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(extractDocumentContent(loaded.doc).text).toBe('one\ntwo\nthree\nfour');
  });
});
