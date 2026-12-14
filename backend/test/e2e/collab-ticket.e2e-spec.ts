import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebsocketProvider } from 'y-websocket';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface TicketBody {
  ticket: string;
  expiresIn: number;
}

describe('the collab gateway accepts only short-lived tickets issued for one document', () => {
  let stack: TestStack;
  let owner: TestUser;
  let first: DocumentBody;
  let second: DocumentBody;
  const providers: WebsocketProvider[] = [];

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'TicketOwner');
    const workspace = await createWorkspace(owner, 'Tickets');
    first = await createDocument(owner, workspace.id, 'First');
    second = await createDocument(owner, workspace.id, 'Second');
  });

  afterAll(async () => {
    for (const provider of providers) provider.destroy();
    await stack.close();
  });

  function open(documentId: string, params: Record<string, string>): WebsocketProvider {
    const provider = new WebsocketProvider(stack.collabUrl, documentId, new Y.Doc(), {
      params,
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      disableBc: true,
      maxBackoffTime: 200,
    });
    providers.push(provider);
    return provider;
  }

  const issue = (documentId: string) => owner.http.post<TicketBody>('/auth/collab-ticket', { documentId });

  const handshake = (documentId: string, ticket: string) =>
    new Promise<number>((resolve) => {
      const socket = new WebSocket(`${stack.collabUrl}/${documentId}?ticket=${encodeURIComponent(ticket)}`);
      socket.on('open', () => {
        resolve(101);
        socket.close();
      });
      socket.on('unexpected-response', (_request, response) => {
        resolve(response.statusCode ?? 0);
        socket.terminate();
      });
      socket.on('error', () => resolve(0));
    });

  it('a ticket from the API opens its document', async () => {
    const response = await issue(first.id);
    expect(response.status).toBe(200);
    expect(response.body.expiresIn).toBeLessThanOrEqual(60);
    const provider = open(first.id, { ticket: response.body.ticket });
    await waitFor(() => provider.synced, { message: 'sync with a ticket' });
  });

  it('a ticket opens one socket only, so a copied ticket cannot open a second one', async () => {
    const { body } = await issue(first.id);
    expect(await handshake(first.id, body.ticket)).toBe(101);
    expect(await handshake(first.id, body.ticket)).toBe(401);

    const fresh = await issue(first.id);
    expect(await handshake(first.id, fresh.body.ticket)).toBe(101);
  });

  it('an access token no longer opens the socket', async () => {
    const provider = open(first.id, { ticket: owner.token });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(provider.synced).toBe(false);
  });

  it('a ticket for one document does not open another', async () => {
    const { body } = await issue(first.id);
    const provider = open(second.id, { ticket: body.ticket });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(provider.synced).toBe(false);
  });

  it('a ticket is not accepted by the REST API', async () => {
    const { body } = await issue(first.id);
    expect((await stack.http.withToken(body.ticket).get('/auth/me')).status).toBe(401);
  });

  it('issuing a ticket requires a signed-in user and a valid document id', async () => {
    expect((await stack.http.post('/auth/collab-ticket', { documentId: first.id })).status).toBe(401);
    expect((await owner.http.post('/auth/collab-ticket', { documentId: 'nope' })).status).toBe(400);
  });
});
