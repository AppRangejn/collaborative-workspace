import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { YDOC_FIELDS } from '../../src/constants/index.js';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { extractDocumentContent, MAX_EXTRACT_DEPTH } from '../../src/modules/documents/content/ydoc-content.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

const DOCUMENT_ID = 'doc-1';

function setup(compactionThreshold = 100) {
  let updateId = 0;
  const db = fakeDatabase({
    document: new FakeTable([['id']]),
    documentState: new FakeTable([['documentId']]),
    documentUpdate: new FakeTable([['documentId', 'updateHash']], () => ({ id: BigInt(++updateId) })),
    user: new FakeTable([['id']]),
  });
  db.document.insert({ id: DOCUMENT_ID, workspaceId: 'ws-1', title: 'Doc', contentVersion: 0, lastEditedById: null });
  for (const id of ['user-1', 'user-a', 'user-b']) db.user.insert({ id });
  const store = new CrdtStoreService(db as unknown as PrismaService, {
    persistDebounceMs: 0,
    compactionThreshold,
    snapshotIntervalMs: 0,
    flushConcurrency: 5,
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

  it('the flush only appends to the log: no lock, no read of the document or its state', async () => {
    const session = editingSession();
    session.type('first');
    const appended = await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), 'user-1');

    expect(appended).toEqual({ documentId: DOCUMENT_ID, stored: true });
    expect(ctx.db.documentUpdate.rows).toHaveLength(1);
    expect(ctx.db.documentUpdate.rows[0]).toMatchObject({ editorId: 'user-1' });
    expect(ctx.db.queries).toEqual([]);
    expect(ctx.db.document.rows[0]).toMatchObject({ contentVersion: 0, lastEditedById: null });
  });

  it('the background projection builds title/text/blocks from the log and bumps the content version', async () => {
    const session = editingSession();
    session.type('first');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), 'user-1');

    const result = await ctx.store.project(DOCUMENT_ID);
    expect(result).toMatchObject({ contentChanged: true, titleChanged: false, contentVersion: 1, workspaceId: 'ws-1' });
    expect(ctx.db.document.rows[0]).toMatchObject({ contentText: 'first', lastEditedById: 'user-1' });
    expect(ctx.db.queries.some((query) => query.includes('pg_advisory_xact_lock'))).toBe(true);

    const again = await ctx.store.project(DOCUMENT_ID);
    expect(again).toMatchObject({ contentChanged: false, contentVersion: 1 });
  });

  it('the same update delivered twice is stored once', async () => {
    const session = editingSession();
    session.type('only once');
    const update = Y.encodeStateAsUpdate(session.doc);

    expect((await ctx.store.append(DOCUMENT_ID, update, 'user-1')).stored).toBe(true);
    expect((await ctx.store.append(DOCUMENT_ID, update, 'user-1')).stored).toBe(false);
    expect(ctx.db.documentUpdate.rows).toHaveLength(1);
  });

  it('loading replays the stored log into an equal document', async () => {
    const session = editingSession();
    session.type('a');
    session.type('b');
    for (const update of session.updates) await ctx.store.append(DOCUMENT_ID, update, null);
    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(loaded.pendingUpdates).toBe(session.updates.length);
    expect(loaded.doc.getXmlFragment(YDOC_FIELDS.CONTENT).toJSON()).toBe(session.doc.getXmlFragment(YDOC_FIELDS.CONTENT).toJSON());
  });

  it('compaction folds the log into a single state without changing the document', async () => {
    const session = editingSession();
    for (const word of ['one', 'two', 'three', 'four']) session.type(word);
    for (const update of session.updates) await ctx.store.append(DOCUMENT_ID, update, null);

    expect((await ctx.store.project(DOCUMENT_ID))?.pendingUpdates).toBe(session.updates.length);
    expect(await ctx.store.compact(DOCUMENT_ID)).toBe(session.updates.length);
    expect(ctx.db.documentState.rows).toHaveLength(1);
    expect(ctx.db.documentUpdate.rows).toHaveLength(0);
    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(extractDocumentContent(loaded.doc).text).toBe('one\ntwo\nthree\nfour');
  });

  it('compaction deletes exactly the rows it merged, so an update committed late (smaller id) is kept', async () => {
    const session = editingSession();
    session.type('merged');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), null);
    await ctx.store.project(DOCUMENT_ID);

    // Simulate a concurrent append that becomes visible only after compaction read the log: it is inserted with a
    // smaller id than the merged row and must survive the delete.
    const late = editingSession();
    late.type('late');
    const originalFindMany = ctx.db.documentUpdate.findMany;
    ctx.db.documentUpdate.findMany = async (args) => {
      const rows = await originalFindMany(args);
      ctx.db.documentUpdate.rows.unshift({ id: 0n, documentId: DOCUMENT_ID, update: Buffer.from(Y.encodeStateAsUpdate(late.doc)), updateHash: 'late', editorId: null });
      ctx.db.documentUpdate.findMany = originalFindMany;
      return rows;
    };
    await ctx.store.compact(DOCUMENT_ID);

    expect(ctx.db.documentUpdate.rows.map((row) => row.updateHash)).toEqual(['late']);
    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(extractDocumentContent(loaded.doc).text).toContain('late');
    expect(extractDocumentContent(loaded.doc).text).toContain('merged');
  });

  it('projection stamps the rows it applied, and compaction folds only stamped rows away', async () => {
    const session = editingSession();
    session.type('projected');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), null);
    await ctx.store.project(DOCUMENT_ID);
    expect(ctx.db.documentUpdate.rows[0]!.projectedAt).toBeInstanceOf(Date);

    // An update whose projection job was lost: it must stay in the log (and be found by the sweeper).
    session.type('lost projection');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), null);
    expect(await ctx.store.compact(DOCUMENT_ID)).toBe(1);
    expect(ctx.db.documentUpdate.rows).toHaveLength(1);
    expect(ctx.db.documentUpdate.rows[0]!.projectedAt).toBeFalsy();

    const loaded = await ctx.store.load(DOCUMENT_ID);
    expect(extractDocumentContent(loaded.doc).text).toContain('lost projection');
    await expect(ctx.store.project(DOCUMENT_ID)).resolves.toMatchObject({ contentChanged: true });
    expect(ctx.db.document.rows[0]!.contentText).toContain('lost projection');
    expect(await ctx.store.compact(DOCUMENT_ID)).toBe(1);
    expect(ctx.db.documentUpdate.rows).toHaveLength(0);
  });

  it('an unchanged projection does not look up the editor', async () => {
    const session = editingSession();
    session.type('same');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), 'user-1');
    await ctx.store.project(DOCUMENT_ID);
    let lookups = 0;
    const findUnique = ctx.db.user.findUnique;
    ctx.db.user.findUnique = (args) => {
      lookups += 1;
      return findUnique(args);
    };
    await expect(ctx.store.project(DOCUMENT_ID)).resolves.toMatchObject({ contentChanged: false });
    expect(lookups).toBe(0);
  });

  it('builds the projection from the stored log, so a lagging instance cannot overwrite newer content', async () => {
    const first = editingSession();
    first.type('from instance A');
    const lagging = new Y.Doc();
    Y.applyUpdate(lagging, Y.encodeStateAsUpdate(first.doc));
    first.type('newer edit on A');

    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(first.doc), 'user-a');
    const laggingEdits: Uint8Array[] = [];
    lagging.on('update', (update: Uint8Array) => laggingEdits.push(update));
    const paragraph = new Y.XmlElement('paragraph');
    const text = new Y.XmlText();
    text.insert(0, 'from instance B');
    paragraph.insert(0, [text]);
    lagging.getXmlFragment(YDOC_FIELDS.CONTENT).push([paragraph]);
    await ctx.store.append(DOCUMENT_ID, Y.mergeUpdates(laggingEdits), 'user-b');
    await ctx.store.project(DOCUMENT_ID);

    const projected = ctx.db.document.rows[0]!.contentText as string;
    expect(projected).toContain('newer edit on A');
    expect(projected).toContain('from instance B');
    expect(ctx.db.document.rows[0]!.lastEditedById).toBe('user-b');
  });

  it('a deleted author does not break the projection', async () => {
    const session = editingSession();
    session.type('orphan');
    await ctx.store.append(DOCUMENT_ID, Y.encodeStateAsUpdate(session.doc), 'deleted-user');
    await expect(ctx.store.project(DOCUMENT_ID)).resolves.toMatchObject({ contentChanged: true });
    expect(ctx.db.document.rows[0]!.lastEditedById).toBeNull();
  });

  it('a missing document yields no projection', async () => {
    await expect(ctx.store.project('gone')).resolves.toBeNull();
  });

  it('a deeply nested list is stored and its projection stops at the extraction depth limit', async () => {
    const doc = new Y.Doc();
    const updates: Uint8Array[] = [];
    doc.on('update', (update: Uint8Array) => updates.push(update));
    doc.transact(() => {
      doc.getXmlFragment(YDOC_FIELDS.CONTENT).insert(0, [new Y.XmlElement('bulletList')]);
      let list = doc.getXmlFragment(YDOC_FIELDS.CONTENT).get(0) as Y.XmlElement;
      for (let depth = 0; depth < 200; depth++) {
        list.insert(0, [new Y.XmlElement('listItem')]);
        const item = list.get(0) as Y.XmlElement;
        item.insert(0, [new Y.XmlElement('bulletList')]);
        list = item.get(0) as Y.XmlElement;
      }
    });

    expect((await ctx.store.append(DOCUMENT_ID, Y.mergeUpdates(updates), 'user-1')).stored).toBe(true);
    await ctx.store.project(DOCUMENT_ID);
    const blocks = ctx.db.document.rows[0]!.contentBlocks as { items: unknown[] }[];
    expect(blocks[0]!.items.length).toBe(MAX_EXTRACT_DEPTH);
  });
});
