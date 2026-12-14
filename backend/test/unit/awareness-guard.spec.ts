import { describe, expect, it } from 'vitest';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { MAX_AWARENESS_IDS_PER_CONNECTION, sanitizeAwarenessUpdate } from '../../src/modules/collab-gateway/awareness-guard.js';

const owner = (displayName: string) => ({ displayName });

function updateFrom(clientId: number, state: Record<string, unknown> | null): Uint8Array {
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

describe('awareness guard', () => {
  it('replaces the client-supplied name with the server-known one and keeps the cursor', () => {
    const alice = owner('Alice');
    const update = updateFrom(11, { user: { name: 'Workspace Owner', color: '#ff0000' }, cursor: { anchor: 1 } });
    const states = decode(sanitizeAwarenessUpdate(update, alice, new Map())!);
    expect(states.get(11)).toEqual({ user: { name: 'Alice', color: '#ff0000' }, cursor: { anchor: 1 } });
  });

  it('drops entries for a client id owned by another connection, including attempts to clear it', () => {
    const alice = owner('Alice');
    const mallory = owner('Mallory');
    const owners = new Map([[11, alice]]);
    expect(sanitizeAwarenessUpdate(updateFrom(11, { user: { name: 'Alice' } }), mallory, owners)).toBeNull();
    expect(sanitizeAwarenessUpdate(updateFrom(11, null), mallory, owners)).toBeNull();
    expect(sanitizeAwarenessUpdate(updateFrom(11, null), alice, owners)).not.toBeNull();
  });

  it('rejects invalid colours and caps how many client ids one connection may claim', () => {
    const alice = owner('Alice');
    const states = decode(sanitizeAwarenessUpdate(updateFrom(5, { user: { color: 'red;background:url(x)' } }), alice, new Map())!);
    expect((states.get(5) as { user: { color: string } }).user.color).toMatch(/^#[0-9a-f]{6}$/i);

    const owners = new Map(Array.from({ length: MAX_AWARENESS_IDS_PER_CONNECTION }, (_, i) => [100 + i, alice] as const));
    expect(sanitizeAwarenessUpdate(updateFrom(999, { user: {} }), alice, owners)).toBeNull();
  });
});
