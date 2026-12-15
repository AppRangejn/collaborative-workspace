import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeStatus, RESTORING_CLOSE_CODE } from '@/components/editor/collab-status';
import { useCollabSession } from '@/components/editor/use-collab-session';

type Handler = (...args: unknown[]) => void;

const { providers, FakeProvider } = vi.hoisted(() => {
  const providers: InstanceType<typeof FakeProvider>[] = [];
  class FakeProvider {
    handlers = new Map<string, Set<Handler>>();
    destroyed = false;
    connects = 0;
    wsconnected = false;
    synced = false;
    shouldConnect = false;
    wsUnsuccessfulReconnects = 0;
    params: Record<string, string>;

    constructor(
      public url: string,
      public roomname: string,
      public doc: { isDestroyed?: boolean },
      options: { params: Record<string, string> },
    ) {
      this.params = options.params;
      providers.push(this);
    }

    on(event: string, handler: Handler) {
      if (!this.handlers.has(event)) this.handlers.set(event, new Set());
      this.handlers.get(event)!.add(handler);
    }

    off(event: string, handler: Handler) {
      this.handlers.get(event)?.delete(handler);
    }

    emit(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) handler(...args);
    }

    shouldReconnect() {
      return true;
    }

    connect() {
      this.connects += 1;
      this.shouldConnect = true;
    }

    destroy() {
      this.destroyed = true;
    }
  }
  return { providers, FakeProvider };
});
type FakeProvider = InstanceType<typeof FakeProvider>;

vi.mock('y-websocket', () => ({ WebsocketProvider: FakeProvider }));

const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
const options = { collabUrl: 'ws://collab.test/collab', documentId: 'doc-1' };

beforeEach(() => {
  providers.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ticket: 'ticket-1' }), { status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useCollabSession under React StrictMode', () => {
  it('ends up with a live document and provider after the double effect run', async () => {
    const { result } = renderHook(() => useCollabSession(options), { wrapper: strict });

    await waitFor(() => expect(result.current.connection).not.toBeNull());
    const { doc, provider } = result.current.connection!;
    const live = providers.filter((p) => !p.destroyed);
    expect(live).toHaveLength(1);
    expect(provider).toBe(live[0]);
    expect(doc.isDestroyed).toBe(false);
    await waitFor(() => expect(live[0]!.connects).toBe(1));
    expect(live[0]!.params.ticket).toBe('ticket-1');
    // The run StrictMode threw away is fully torn down and never connects.
    for (const discarded of providers.filter((p) => p.destroyed)) expect(discarded.connects).toBe(0);
  });

  it('destroys the pair on unmount and does not reuse it for another document', async () => {
    const { result, rerender, unmount } = renderHook((props: typeof options) => useCollabSession(props), {
      wrapper: strict,
      initialProps: options,
    });
    await waitFor(() => expect(result.current.connection).not.toBeNull());
    const first = result.current.connection!;

    rerender({ ...options, documentId: 'doc-2' });
    await waitFor(() => expect(result.current.connection?.provider.roomname).toBe('doc-2'));
    expect((first.provider as unknown as FakeProvider).destroyed).toBe(true);
    expect(first.doc.isDestroyed).toBe(true);

    unmount();
    expect(providers.every((p) => p.destroyed)).toBe(true);
  });
});

describe('restoring a version', () => {
  it('a RESTORING close shows the restoring state until the next full sync', async () => {
    const { result } = renderHook(() => useCollabSession(options));
    await waitFor(() => expect(result.current.connection).not.toBeNull());
    const provider = result.current.connection!.provider as unknown as FakeProvider;

    act(() => {
      provider.synced = true;
      provider.emit('sync', true);
    });
    expect(result.current.status.state).toBe('synced');

    act(() => {
      provider.synced = false;
      provider.emit('connection-close', { code: RESTORING_CLOSE_CODE }, provider);
    });
    expect(result.current.status.state).toBe('restoring');
    expect(describeStatus(result.current.status)).toMatchObject({ label: 'Restoring version…', tone: 'warn' });

    // A refused reconnect while the restore is still running keeps the state instead of flipping to offline.
    act(() => {
      provider.wsUnsuccessfulReconnects = 1;
      provider.emit('connection-close', { code: RESTORING_CLOSE_CODE }, provider);
    });
    expect(result.current.status.state).toBe('restoring');

    act(() => {
      provider.wsconnected = true;
      provider.wsUnsuccessfulReconnects = 0;
      provider.synced = true;
      provider.emit('sync', true);
    });
    expect(result.current.status.state).toBe('synced');
  });
});
