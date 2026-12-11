import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CrdtStoreService } from '../../src/modules/collab-gateway/persistence/crdt-store.service.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { appendParagraph, connectCollab, documentText, type CollabClient } from './support/collab-client.js';
import { createDocument, createWorkspace, type DocumentBody, type InvitationBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

describe('workspace → document → invited Viewer cannot edit', () => {
  let stack: TestStack;
  let owner: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let workspaceId: string;
  let document: DocumentBody;
  const clients: CollabClient[] = [];

  beforeAll(async () => {
    stack = await startTestStack();
    [owner, viewer, outsider] = await Promise.all([
      registerUser(stack.http, 'Owner'),
      registerUser(stack.http, 'Viewer'),
      registerUser(stack.http, 'Outsider'),
    ]);
  });

  afterAll(async () => {
    for (const client of clients) client.destroy();
    await stack.close();
  });

  it('owner creates a workspace and a document', async () => {
    workspaceId = (await createWorkspace(owner, 'Acme')).id;
    document = await createDocument(owner, workspaceId, 'Roadmap');
    expect(document.permissions).toMatchObject({ level: 'EDIT', canEdit: true, canManage: true });
  });

  it('owner writes content over the collaboration socket', async () => {
    const client = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(client);
    await client.synced();
    appendParagraph(client.doc, 'owner-1', 'Owner text');
    const prisma = stack.api.get(PrismaService);
    await waitFor(
      async () => (await prisma.document.findUnique({ where: { id: document.id } }))?.contentText.includes('Owner text'),
      { message: 'owner content persisted' },
    );
  });

  it('owner invites the user as Viewer and the invitation is accepted', async () => {
    const invite = await owner.http.post<InvitationBody>(`/workspaces/${workspaceId}/invitations`, {
      email: viewer.email,
      role: 'VIEWER',
    });
    expect(invite.status).toBe(201);
    expect(invite.body.role).toBe('VIEWER');

    const pending = await viewer.http.get<InvitationBody[]>('/invitations');
    expect(pending.body.map((i) => i.id)).toContain(invite.body.id);

    const accepted = await viewer.http.post(`/invitations/${invite.body.id}/accept`);
    expect(accepted.status).toBe(200);
  });

  it('Viewer can read the document but gets read-only permissions', async () => {
    const response = await viewer.http.get<DocumentBody>(`/documents/${document.id}`);
    expect(response.status).toBe(200);
    expect(response.body.permissions).toMatchObject({
      level: 'VIEW',
      canView: true,
      canComment: false,
      canEdit: false,
      canManage: false,
    });
  });

  it.each([
    ['rename icon', (v: TestUser) => v.http.patch<ApiError>(`/documents/${document.id}`, { icon: '🔥' })],
    ['create a page', (v: TestUser) => v.http.post<ApiError>(`/workspaces/${workspaceId}/documents`, { title: 'X' })],
    ['delete', (v: TestUser) => v.http.delete<ApiError>(`/documents/${document.id}`)],
    ['move', (v: TestUser) => v.http.post<ApiError>(`/documents/${document.id}/move`, { parentId: null })],
    ['publish', (v: TestUser) => v.http.post<ApiError>(`/documents/${document.id}/publication`)],
    ['create share link', (v: TestUser) => v.http.post<ApiError>(`/documents/${document.id}/share-links`, { level: 'VIEW' })],
    ['share by email', (v: TestUser) => v.http.put<ApiError>(`/documents/${document.id}/shares`, { email: v.email, level: 'EDIT' })],
    ['create snapshot', (v: TestUser) => v.http.post<ApiError>(`/documents/${document.id}/versions`)],
    ['comment', (v: TestUser) => v.http.post<ApiError>(`/documents/${document.id}/threads`, { blockId: 'owner-1', body: 'hi' })],
  ])('Viewer is rejected by the API: %s', async (_, call) => {
    const response = await call(viewer);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('FORBIDDEN');
  });

  it('a non-member does not learn that the document exists', async () => {
    const response = await outsider.http.get<ApiError>(`/documents/${document.id}`);
    expect(response.status).toBe(404);
  });

  it('Viewer edits sent over the socket are dropped and never reach other clients or storage', async () => {
    const ownerClient = clients[0]!;
    const viewerClient = connectCollab(stack.collabUrl, document.id, viewer.token);
    clients.push(viewerClient);
    await viewerClient.synced();
    expect(documentText(viewerClient.doc)).toContain('Owner text');

    appendParagraph(viewerClient.doc, 'viewer-1', 'Viewer sneaky edit');
    appendParagraph(ownerClient.doc, 'owner-2', 'Owner after viewer');

    await waitFor(() => documentText(viewerClient.doc).includes('Owner after viewer'), {
      message: 'viewer receives owner broadcast',
    });
    const prisma = stack.api.get(PrismaService);
    await waitFor(
      async () =>
        (await prisma.document.findUnique({ where: { id: document.id } }))?.contentText.includes('Owner after viewer'),
      { message: 'owner change persisted' },
    );

    expect(documentText(ownerClient.doc)).not.toContain('Viewer sneaky edit');
    const stored = await stack.collab.get(CrdtStoreService).load(document.id);
    expect(documentText(stored.doc)).toContain('Owner after viewer');
    expect(documentText(stored.doc)).not.toContain('Viewer sneaky edit');
    const row = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
    expect(row.contentText).not.toContain('Viewer sneaky edit');
    expect(row.lastEditedById).toBe(owner.id);
  });

  it('an outsider cannot open the collaboration socket', async () => {
    const client = connectCollab(stack.collabUrl, document.id, outsider.token);
    clients.push(client);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(client.provider.wsconnected).toBe(false);
    expect(client.provider.synced).toBe(false);
  });

  it('a share link with an expiry stops working once it expires', async () => {
    const past = await owner.http.post<ApiError>(`/documents/${document.id}/share-links`, {
      level: 'VIEW',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    expect(past.status).toBe(400);

    const created = await owner.http.post<{ token: string; expiresAt: string }>(`/documents/${document.id}/share-links`, {
      level: 'EDIT',
      expiresAt: new Date(Date.now() + 3000).toISOString(),
    });
    expect(created.status).toBe(201);
    expect(created.body.expiresAt).not.toBeNull();

    const active = await outsider.http.post<{ documentId: string; level: string }>('/share-links/resolve', { token: created.body.token });
    expect(active.status).toBe(200);
    expect(active.body).toMatchObject({ documentId: document.id, level: 'EDIT' });
    const linked = outsider.http.withShareToken(created.body.token);
    expect((await linked.get(`/documents/${document.id}`)).status).toBe(200);

    const live = connectCollab(stack.collabUrl, document.id, outsider.token, created.body.token);
    clients.push(live);
    await live.synced();
    expect(live.provider.wsconnected).toBe(true);

    await waitFor(() => live.closeCodes.includes(4403), { timeoutMs: 5_000, message: 'the open socket to be closed when the link expires' });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(live.provider.wsconnected).toBe(false);
    appendParagraph(live.doc, 'expired-link', 'written after the link expired');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(live.provider.wsconnected).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 500));
    const expired = await outsider.http.post<ApiError>('/share-links/resolve', { token: created.body.token });
    expect(expired.status).toBe(404);
    expect(expired.body.code).toBe('SHARE_LINK_INVALID');
    expect((await linked.get<ApiError>(`/documents/${document.id}`)).status).toBe(404);
  });

  it('joining the workspace with a higher role reconnects an open read-only socket with the new permissions', async () => {
    const shared = await owner.http.put(`/documents/${document.id}/shares`, { email: outsider.email, level: 'VIEW' });
    expect(shared.status).toBe(200);

    const live = connectCollab(stack.collabUrl, document.id, outsider.token);
    clients.push(live);
    await live.synced();

    const invite = await owner.http.post<InvitationBody>(`/workspaces/${workspaceId}/invitations`, {
      email: outsider.email,
      role: 'EDITOR',
    });
    expect(invite.status).toBe(201);
    expect((await outsider.http.post(`/invitations/${invite.body.id}/accept`)).status).toBe(200);

    await waitFor(() => live.closeCodes.includes(4409), { timeoutMs: 5_000, message: 'the read-only socket to be closed with permissions-changed' });

    const reopened = connectCollab(stack.collabUrl, document.id, outsider.token);
    clients.push(reopened);
    await reopened.synced();
    appendParagraph(reopened.doc, 'joined-editor', 'written after joining as Editor');

    const crdt = stack.collab.get(CrdtStoreService);
    await waitFor(async () => {
      const { doc } = await crdt.load(document.id);
      const text = documentText(doc);
      doc.destroy();
      return text.includes('written after joining as Editor');
    }, { timeoutMs: 10_000, message: 'the new Editor edit to be persisted' });
  });
});
