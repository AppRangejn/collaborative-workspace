import * as encoding from 'lib0/encoding';
import { describe, expect, it, vi } from 'vitest';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { TokenBucket } from '../../src/common/utils/token-bucket.js';
import {
  AWARENESS_STATE_MAX_BYTES,
  COLLAB_INBOUND_MESSAGE_BURST,
  COLLAB_MAX_DOCUMENT_BYTES,
  WS_CLOSE,
} from '../../src/constants/index.js';
import { sanitizeAwarenessUpdate } from '../../src/modules/collab-gateway/awareness-guard.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';

const metric = () => ({ inc: () => undefined, dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

function service(seed: (doc: Y.Doc) => void = () => undefined) {
  const svc = new CollabSessionService(
    {
      load: () => {
        const doc = new Y.Doc();
        seed(doc);
        return Promise.resolve({ doc, pendingUpdates: 0 });
      },
      append: (documentId: string) =>
        Promise.resolve({ documentId, workspaceId: 'ws-1', contentVersion: 1, titleChanged: false, contentChanged: true, stored: true, publicationSlug: null }),
    } as never,
    { lastSnapshotAt: () => Promise.resolve(new Date()), createSnapshot: () => Promise.resolve() } as never,
    { contentChanged: () => Promise.resolve(), enqueueProjection: () => Promise.resolve() } as never,
    {} as never,
    { instanceId: 'a', on: () => undefined, publish: () => Promise.resolve(), markLive: () => Promise.resolve(), isRestoreLocked: () => Promise.resolve(false) } as never,
    {
      sessions: metric(),
      connections: metric(),
      updatesApplied: metric(),
      updatesRejected: metric(),
      updatesPublished: metric(),
      flushes: metric(),
      flushDuration: metric(),
    } as never,
    { persistDebounceMs: 60_000, snapshotIntervalMs: 3_600_000, compactionThreshold: 200, flushConcurrency: 5 } as never,
  );
  svc.onModuleInit();
  return svc;
}

function fakeSocket() {
  const handlers = new Map<string, ((data: Buffer) => void)[]>();
  return {
    readyState: 1,
    OPEN: 1,
    close: vi.fn(),
    send: vi.fn(),
    off: vi.fn(),
    on: (event: string, handler: (data: Buffer) => void) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    receive: (message: Uint8Array) => {
      for (const handler of handlers.get('message') ?? []) handler(Buffer.from(message));
    },
  };
}

async function joined(svc: CollabSessionService, canEdit = true) {
  const socket = fakeSocket();
  await svc.join('doc-1', 'ws-1', { socket: socket as never, userId: 'u1', displayName: 'U', canEdit, awarenessIds: new Set() });
  const session = (svc as unknown as { sessions: Map<string, { doc: Y.Doc }> }).sessions.get('doc-1')!;
  return { socket, session };
}

function updateMessage(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

function textUpdate(text: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getText('t').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

describe('collab gateway limits against a misbehaving client', () => {
  it('closes a connection that floods messages with a retryable code', async () => {
    const svc = service();
    const { socket } = await joined(svc);
    const message = updateMessage(textUpdate('x'));
    for (let i = 0; i < COLLAB_INBOUND_MESSAGE_BURST + 100; i++) socket.receive(message);
    expect(socket.close).toHaveBeenCalledWith(WS_CLOSE.RATE_LIMITED, 'Too many messages');
    expect(WS_CLOSE.RATE_LIMITED).toBeGreaterThanOrEqual(4500);
  });

  it('normal typing stays well below the limit', async () => {
    const svc = service();
    const { socket } = await joined(svc);
    for (let i = 0; i < 100; i++) socket.receive(updateMessage(textUpdate(`k${i}`)));
    expect(socket.close).not.toHaveBeenCalled();
  });

  it('rejects an update that would grow the document past its size limit and keeps the document as it was', async () => {
    const chunk = 'a'.repeat(512 * 1024);
    const svc = service((doc) => {
      const text = doc.getText('t');
      while (Y.encodeStateAsUpdate(doc).byteLength < COLLAB_MAX_DOCUMENT_BYTES - 256 * 1024) text.insert(text.length, chunk);
    });
    const { socket, session } = await joined(svc);
    const before = session.doc.getText('t').length;

    socket.receive(updateMessage(textUpdate('b'.repeat(512 * 1024))));

    expect(socket.close).toHaveBeenCalledWith(WS_CLOSE.DOCUMENT_TOO_LARGE, 'Document is too large');
    expect(session.doc.getText('t').length).toBe(before);
  });

  it('accepts ordinary edits to a large document that is still under the limit', async () => {
    const chunk = 'a'.repeat(512 * 1024);
    const svc = service((doc) => {
      const text = doc.getText('t');
      for (let i = 0; i < 8; i++) text.insert(text.length, chunk);
    });
    const { socket } = await joined(svc);
    socket.receive(updateMessage(textUpdate('edit')));
    expect(socket.close).not.toHaveBeenCalled();
  });
});

describe('awareness state limits', () => {
  function updateFrom(clientId: number, state: Record<string, unknown>): Uint8Array {
    const doc = new Y.Doc();
    doc.clientID = clientId;
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(state);
    return awarenessProtocol.encodeAwarenessUpdate(awareness, [clientId]);
  }

  function decode(update: Uint8Array): Map<number, unknown> {
    const awareness = new awarenessProtocol.Awareness(new Y.Doc());
    awarenessProtocol.applyAwarenessUpdate(awareness, update, null);
    return awareness.getStates();
  }

  it('drops fields other than the user and the cursor instead of relaying them to every peer', () => {
    const update = updateFrom(7, { user: { name: 'x' }, cursor: { anchor: 1 }, junk: 'y'.repeat(100) });
    expect(decode(sanitizeAwarenessUpdate(update, { displayName: 'Alice' }, new Map())!).get(7)).toEqual({
      user: { name: 'Alice', color: '#71717a' },
      cursor: { anchor: 1 },
    });
  });

  it('ignores an oversized state', () => {
    const update = updateFrom(7, { user: { name: 'x' }, cursor: { anchor: 'z'.repeat(AWARENESS_STATE_MAX_BYTES) } });
    expect(sanitizeAwarenessUpdate(update, { displayName: 'Alice' }, new Map())).toBeNull();
  });
});

describe('TokenBucket', () => {
  it('takes several tokens at once and refuses an amount above what is left', () => {
    let now = 0;
    const bucket = new TokenBucket(10, 100, () => now);
    expect(bucket.tryTake(60)).toBe(true);
    expect(bucket.tryTake(60)).toBe(false);
    now = 2_000;
    expect(bucket.tryTake(60)).toBe(true);
  });
});
