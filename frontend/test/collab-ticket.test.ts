import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const callUpstream = vi.fn<(input: { method: string; path: string; body?: ArrayBuffer }) => Promise<Response>>(() =>
  Promise.resolve(Response.json({ ticket: 't', expiresIn: 60 })),
);
vi.mock('@/lib/api/upstream', () => ({ callUpstream }));

const { GET } = await import('@/app/api/auth/collab-ticket/route');
const { NextRequest } = await import('next/server');
const { jitterReconnects } = await import('@/components/editor/jittered-reconnect');

const DOC = '01938a2b-0000-7000-8000-000000000001';

describe('collab tickets in the browser', () => {
  afterEach(() => callUpstream.mockClear());

  it('asks the API for a ticket bound to the requested document', async () => {
    const response = await GET(new NextRequest(`http://localhost/api/auth/collab-ticket?documentId=${DOC}`));
    expect(response.status).toBe(200);
    const call = callUpstream.mock.calls[0]![0];
    expect(call).toMatchObject({ method: 'POST', path: '/auth/collab-ticket' });
    expect(JSON.parse(new TextDecoder().decode(call.body))).toEqual({ documentId: DOC });
  });

  it('rejects a malformed document id without calling the API', async () => {
    const response = await GET(new NextRequest('http://localhost/api/auth/collab-ticket?documentId=../auth/me'));
    expect(response.status).toBe(400);
    expect(callUpstream).not.toHaveBeenCalled();
  });

  it('a reconnect goes through the ticket-fetching connect instead of reusing the old ticket', () => {
    const listeners: ((event: CloseEvent | null) => void)[] = [];
    const provider = {
      shouldConnect: true,
      wsUnsuccessfulReconnects: 0,
      shouldReconnect: () => true,
      connect: vi.fn<() => void>(),
      on: (_name: string, listener: (event: CloseEvent | null) => void) => listeners.push(listener),
      off: vi.fn<() => void>(),
    };
    const connect = vi.fn<() => void>();
    let scheduled: (() => void) | null = null;
    jitterReconnects(provider as never, {
      connect,
      setTimeout: (callback) => {
        scheduled = callback;
        return 0 as unknown as ReturnType<typeof setTimeout>;
      },
    });

    for (const listener of listeners) listener({ code: 1006, reason: '' } as CloseEvent);
    scheduled!();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(provider.connect).not.toHaveBeenCalled();
  });
});
