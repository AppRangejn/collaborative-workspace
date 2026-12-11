import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { appendParagraph, connectCollab, documentText, paragraphText, type CollabClient } from './support/collab-client.js';
import { addMember, createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

const WS_DOCUMENT_DELETED = 4410;

describe('two clients edit the same document concurrently', () => {
  let stack: TestStack;
  let alice: TestUser;
  let bob: TestUser;
  let workspaceId: string;
  let document: DocumentBody;
  let a: CollabClient;
  let b: CollabClient;

  beforeAll(async () => {
    stack = await startTestStack();
    [alice, bob] = await Promise.all([registerUser(stack.http, 'Alice'), registerUser(stack.http, 'Bob')]);
    workspaceId = (await createWorkspace(alice, 'Team')).id;
    await addMember(alice, workspaceId, bob, 'EDITOR');
    document = await createDocument(alice, workspaceId, 'Shared notes');
    a = connectCollab(stack.collabUrl, document.id, alice.token);
    b = connectCollab(stack.collabUrl, document.id, bob.token);
    await Promise.all([a.synced(), b.synced()]);
  });

  afterAll(async () => {
    a.destroy();
    b.destroy();
    await stack.close();
  });

  const converged = () => Y.encodeStateVector(a.doc).toString() === Y.encodeStateVector(b.doc).toString();

  it('both clients see the initial title from the server state', () => {
    expect(a.doc.getText('title').toJSON()).toBe('Shared notes');
    expect(b.doc.getText('title').toJSON()).toBe('Shared notes');
  });

  it('simultaneous edits to the same block and to different blocks are all kept', async () => {
    appendParagraph(a.doc, 'p1', 'shared block');
    await waitFor(() => documentText(b.doc).includes('shared block'), { message: 'initial block on bob' });

    b.provider.disconnect();
    const aText = a.doc.getXmlFragment('content').get(0) as Y.XmlElement;
    const bText = b.doc.getXmlFragment('content').get(0) as Y.XmlElement;
    (aText.get(0) as Y.XmlText).insert(0, 'ALICE ');
    (bText.get(0) as Y.XmlText).insert('shared block'.length, ' BOB');
    a.doc.getText('title').insert(0, 'Our ');
    appendParagraph(a.doc, 'p-alice', 'alice only');
    appendParagraph(b.doc, 'p-bob', 'bob only');
    b.provider.connect();

    await waitFor(converged, { message: 'state vectors converge', timeoutMs: 15_000 });
    await waitFor(() => documentText(a.doc) === documentText(b.doc), { message: 'equal content' });

    const merged = paragraphText(a.doc, 0);
    expect(merged).toBe('ALICE shared block BOB');
    expect(documentText(a.doc)).toContain('alice only');
    expect(documentText(a.doc)).toContain('bob only');
    expect(b.doc.getText('title').toJSON()).toBe('Our Shared notes');
  });

  it('interleaved typing in one block from both clients converges without loss', async () => {
    const target = (doc: Y.Doc) => (doc.getXmlFragment('content').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    for (let i = 0; i < 20; i++) {
      target(a.doc).insert(0, 'a');
      target(b.doc).insert(target(b.doc).length, 'b');
    }
    await waitFor(converged, { message: 'converge after interleaving', timeoutMs: 15_000 });
    const text = paragraphText(a.doc, 0);
    expect(text).toBe(paragraphText(b.doc, 0));
    expect(text.split('a').length - 1).toBeGreaterThanOrEqual(20);
    expect(text.split('b').length - 1).toBeGreaterThanOrEqual(20 + 1);
  });

  it('re-delivering the same updates on reconnect does not duplicate content', async () => {
    const before = documentText(a.doc);
    b.provider.disconnect();
    b.provider.connect();
    await b.synced();
    a.provider.disconnect();
    a.provider.connect();
    await a.synced();
    await waitFor(converged, { message: 'converge after reconnects' });
    expect(documentText(a.doc)).toBe(before);
    expect(documentText(b.doc)).toBe(before);
  });

  it('the merged result is persisted and the projection, title and tree are updated', async () => {
    const expected = documentText(a.doc);
    const prisma = stack.api.get(PrismaService);
    await waitFor(
      async () => {
        const stored = await stack.collab.get(CrdtStoreService).load(document.id);
        const ok = documentText(stored.doc) === expected;
        stored.doc.destroy();
        return ok;
      },
      { message: 'stored CRDT state equals merged state', timeoutMs: 15_000 },
    );
    const row = await waitFor(
      async () => {
        const current = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
        return current.title === 'Our Shared notes' && current.contentText.includes('bob only') ? current : null;
      },
      { message: 'projection updated' },
    );
    expect(row.contentText).toContain('alice only');

    const tree = await bob.http.get<Array<{ id: string; title: string }>>(`/workspaces/${workspaceId}/documents/tree`);
    expect(tree.body.find((node) => node.id === document.id)?.title).toBe('Our Shared notes');
  });

  it('deleting the document while it is being edited disconnects editors and blocks reconnects', async () => {
    const response = await alice.http.delete(`/documents/${document.id}`);
    expect(response.status).toBe(204);
    await waitFor(() => a.closeCodes.includes(WS_DOCUMENT_DELETED) && b.closeCodes.includes(WS_DOCUMENT_DELETED), {
      message: 'document-deleted close code',
    });
    const late = connectCollab(stack.collabUrl, document.id, bob.token);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(late.provider.synced).toBe(false);
    late.destroy();
  });
});
