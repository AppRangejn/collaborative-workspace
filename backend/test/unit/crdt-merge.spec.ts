import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { YDOC_FIELDS } from '../../src/constants/index.js';
import { buildRestoreUpdate } from '../../src/modules/collab-gateway/persistence/document-versions.service.js';
import { docFromState, extractDocumentContent } from '../../src/modules/documents/content/ydoc-content.js';

const content = (doc: Y.Doc) => doc.getXmlFragment(YDOC_FIELDS.CONTENT);

function paragraph(blockId: string, text: string, attributes: Record<string, unknown> = {}): Y.XmlElement {
  const element = new Y.XmlElement('paragraph');
  element.setAttribute('blockId', blockId);
  const xmlText = new Y.XmlText();
  xmlText.insert(0, text, attributes);
  element.insert(0, [xmlText]);
  return element;
}

const blockText = (doc: Y.Doc, index: number): string =>
  ((content(doc).get(index) as Y.XmlElement).get(0) as Y.XmlText).toJSON();

const fullText = (doc: Y.Doc): string => extractDocumentContent(doc).text;

function replica(base: Uint8Array, clientID: number): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  Y.applyUpdate(doc, base);
  return doc;
}

function collect(doc: Y.Doc): Uint8Array[] {
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));
  return updates;
}

function baseState(): Uint8Array {
  const doc = new Y.Doc();
  doc.clientID = 1;
  doc.getText(YDOC_FIELDS.TITLE).insert(0, 'Plan');
  content(doc).insert(0, [paragraph('b1', 'hello world')]);
  return Y.encodeStateAsUpdate(doc);
}

describe('CRDT merge of concurrent edits', () => {
  it('concurrent edits of the same block converge to the same result in any delivery order', () => {
    const base = baseState();
    const alice = replica(base, 10);
    const bob = replica(base, 20);
    const aliceUpdates = collect(alice);
    const bobUpdates = collect(bob);

    ((content(alice).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'A:');
    ((content(bob).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(11, ' :B');
    ((content(bob).get(0) as Y.XmlElement).get(0) as Y.XmlText).delete(0, 5);

    const server1 = replica(base, 99);
    [...aliceUpdates, ...bobUpdates].forEach((u) => Y.applyUpdate(server1, u));
    const server2 = replica(base, 98);
    [...bobUpdates, ...aliceUpdates].forEach((u) => Y.applyUpdate(server2, u));

    expect(blockText(server1, 0)).toBe('A: world :B');
    expect(blockText(server2, 0)).toBe(blockText(server1, 0));
    expect(Y.encodeStateVector(server1)).toEqual(Y.encodeStateVector(server2));
  });

  it('concurrent block insertions at the same position keep both blocks in a deterministic order', () => {
    const base = baseState();
    const alice = replica(base, 10);
    const bob = replica(base, 20);
    content(alice).insert(1, [paragraph('a', 'from alice')]);
    content(bob).insert(1, [paragraph('b', 'from bob')]);

    Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));
    Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));

    expect(content(alice).length).toBe(3);
    expect(fullText(alice)).toBe(fullText(bob));
    expect(fullText(alice)).toContain('from alice');
    expect(fullText(alice)).toContain('from bob');
  });

  it('a block deleted by one client while another edits it resolves without errors on every replica', () => {
    const base = baseState();
    const alice = replica(base, 10);
    const bob = replica(base, 20);
    content(alice).delete(0, 1);
    ((content(bob).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'late edit ');

    Y.applyUpdate(alice, Y.encodeStateAsUpdate(bob));
    Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));

    expect(content(alice).length).toBe(0);
    expect(fullText(bob)).toBe(fullText(alice));
  });

  it('re-delivery of the same update is idempotent', () => {
    const base = baseState();
    const alice = replica(base, 10);
    const updates = collect(alice);
    ((content(alice).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, 'once ');

    const server = replica(base, 99);
    for (let i = 0; i < 3; i++) updates.forEach((u) => Y.applyUpdate(server, u));
    Y.applyUpdate(server, Y.encodeStateAsUpdate(alice));

    expect(blockText(server, 0)).toBe('once hello world');
  });

  it('updates delivered out of causal order are buffered and applied once dependencies arrive', () => {
    const base = baseState();
    const alice = replica(base, 10);
    const updates = collect(alice);
    const text = (content(alice).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.insert(0, '1');
    text.insert(1, '2');
    text.insert(2, '3');

    const server = replica(base, 99);
    [...updates].reverse().forEach((u) => Y.applyUpdate(server, u));

    expect(blockText(server, 0)).toBe('123hello world');
  });

  it('randomised concurrent sessions converge on all replicas', () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const base = baseState();
    const replicas = [replica(base, 10), replica(base, 20), replica(base, 30)];

    for (let round = 0; round < 30; round++) {
      for (const doc of replicas) {
        const fragment = content(doc);
        if (fragment.length === 0 || random() < 0.2) {
          fragment.insert(Math.floor(random() * (fragment.length + 1)), [paragraph(`r${round}`, `p${round}`)]);
        } else {
          const block = fragment.get(Math.floor(random() * fragment.length)) as Y.XmlElement;
          const text = block.get(0) as Y.XmlText;
          if (random() < 0.7 || text.length === 0) text.insert(Math.floor(random() * (text.length + 1)), 'x');
          else text.delete(Math.floor(random() * text.length), 1);
        }
      }
      if (round % 5 === 4) {
        const [a, b] = [replicas[Math.floor(random() * 3)]!, replicas[Math.floor(random() * 3)]!];
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
      }
    }
    for (const target of replicas) for (const source of replicas) Y.applyUpdate(target, Y.encodeStateAsUpdate(source));

    const [first, ...rest] = replicas.map((doc) => content(doc).toJSON());
    for (const other of rest) expect(other).toBe(first);
  });
});

describe('CRDT persistence model', () => {
  it('a compacted state plus the remaining incremental updates rebuilds the exact document', () => {
    const live = replica(baseState(), 10);
    const updates = collect(live);
    const text = (content(live).get(0) as Y.XmlElement).get(0) as Y.XmlText;
    for (let i = 0; i < 10; i++) text.insert(0, String(i));

    const compactedPrefix = docFromState(baseState(), updates.slice(0, 6));
    const state = Y.encodeStateAsUpdate(compactedPrefix);
    const rebuilt = docFromState(state, updates.slice(6));
    const rebuiltWithOverlap = docFromState(state, updates.slice(3));

    expect(content(rebuilt).toJSON()).toBe(content(live).toJSON());
    expect(content(rebuiltWithOverlap).toJSON()).toBe(content(live).toJSON());
  });

  it('restoring a version is a forward update that every replica converges on, keeping later concurrent edits', () => {
    const base = baseState();
    const versionDoc = replica(base, 50);

    const server = replica(base, 99);
    content(server).insert(1, [paragraph('b2', 'added later')]);
    server.getText(YDOC_FIELDS.TITLE).insert(4, ' v2');

    const client = replica(Y.encodeStateAsUpdate(server), 77);
    const restore = buildRestoreUpdate(server, versionDoc);
    content(client).insert(0, [paragraph('c', 'concurrent with restore')]);

    Y.applyUpdate(client, restore);
    Y.applyUpdate(server, Y.encodeStateAsUpdate(client));

    expect(content(server).toJSON()).toBe(content(client).toJSON());
    expect(server.getText(YDOC_FIELDS.TITLE).toJSON()).toBe('Plan');
    expect(fullText(server)).toContain('hello world');
    expect(fullText(server)).not.toContain('added later');
    expect(fullText(server)).toContain('concurrent with restore');
  });
});

describe('projection of the Y.Doc into sanitized blocks', () => {
  it('maps every supported block type and strips unsafe links and unknown nodes', () => {
    const doc = new Y.Doc();
    const fragment = content(doc);
    doc.getText(YDOC_FIELDS.TITLE).insert(0, '  Spec\n  title ');

    const heading = new Y.XmlElement('heading');
    heading.setAttribute('level', '1');
    const headingText = new Y.XmlText();
    headingText.insert(0, 'Intro');
    heading.insert(0, [headingText]);

    const linked = paragraph('p1', 'safe', { link: { href: 'https://example.com' }, bold: true });
    const unsafe = paragraph('p2', 'evil', { link: { href: 'javascript:alert(1)' } });

    const bullets = new Y.XmlElement('bulletList');
    const item = new Y.XmlElement('listItem');
    item.insert(0, [paragraph('li', 'item one')]);
    bullets.insert(0, [item]);

    const tasks = new Y.XmlElement('taskList');
    const task = new Y.XmlElement('taskItem');
    task.setAttribute('checked', 'true');
    task.insert(0, [paragraph('ti', 'done task')]);
    tasks.insert(0, [task]);

    const code = new Y.XmlElement('codeBlock');
    code.setAttribute('language', 'TypeScript');
    const codeText = new Y.XmlText();
    codeText.insert(0, 'const a = <b>1</b>;');
    code.insert(0, [codeText]);

    const image = new Y.XmlElement('image');
    image.setAttribute('attachmentId', '0190a6f0-0000-7000-8000-000000000001');
    image.setAttribute('alt', 'diagram');
    const brokenImage = new Y.XmlElement('image');
    brokenImage.setAttribute('attachmentId', '../../etc/passwd');

    fragment.insert(0, [heading, linked, unsafe, bullets, tasks, code, image, brokenImage]);

    const result = extractDocumentContent(doc);
    expect(result.title).toBe('Spec title');
    expect(result.blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'paragraph',
      'bulletList',
      'taskList',
      'codeBlock',
      'image',
    ]);
    expect(result.blocks[0]).toMatchObject({ type: 'heading', level: 1 });
    expect(result.blocks[1]).toMatchObject({ content: [{ text: 'safe', marks: ['bold'], href: 'https://example.com/' }] });
    expect(result.blocks[2]).toEqual({ id: 'p2', type: 'paragraph', content: [{ text: 'evil' }] });
    expect(result.blocks[4]).toMatchObject({ items: [{ checked: true, content: [{ text: 'done task' }] }] });
    expect(result.blocks[5]).toMatchObject({ language: 'typescript', code: 'const a = <b>1</b>;' });
    expect(result.text).toContain('item one');
  });
});
