import { JwtService } from '@nestjs/jwt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendParagraph, collabTicket, connectCollab, documentText, type CollabClient } from './support/collab-client.js';
import { createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface TreeNode {
  id: string;
}

describe('fixes from the pre-submission review', () => {
  let stack: TestStack;
  let owner: TestUser;
  let workspaceId: string;
  const clients: CollabClient[] = [];

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'Reviewer');
    workspaceId = (await createWorkspace(owner, 'Review fixes')).id;
  });

  afterAll(async () => {
    for (const client of clients) client.destroy();
    await stack.close();
  });

  it('refresh is limited per token even when the client rotates X-Forwarded-For', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const response = await fetch(`${stack.apiUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${i}` },
        body: JSON.stringify({ refreshToken: 'not-a-real-refresh-token-0123456789' }),
      });
      await response.text();
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('a correct password after a few failures still signs in and resets the failure counter', async () => {
    const login = (password: string) => stack.http.post<ApiError>('/auth/login', { email: owner.email, password });
    for (let i = 0; i < 4; i++) expect((await login(`wrong-password-${i}`)).status).toBe(401);
    expect((await login('correct-horse-battery')).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login(`wrong-again-${i}`)).status).toBe(401);
    expect((await login('correct-horse-battery')).status).toBe(200);
  });

  it('the gateway closes a socket when its access token expires and the client reconnects with a fresh one', async () => {
    const document: DocumentBody = await createDocument(owner, workspaceId, 'Short token');
    const shortLived = await new JwtService().signAsync(
      { sub: owner.id, email: owner.email, typ: 'access' },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 2, algorithm: 'HS256' },
    );
    const client = connectCollab(stack.collabUrl, document.id, shortLived);
    clients.push(client);
    await client.synced();

    await waitFor(() => client.closeCodes.includes(4001), { timeoutMs: 6_000, message: 'token expiry close' });
    client.provider.params = { ticket: await collabTicket(owner.token, document.id) };
    await waitFor(() => client.provider.synced, { timeoutMs: 10_000, message: 'resync with a fresh token' });
    appendParagraph(client.doc, 'after-expiry', 'written after reconnect');

    const reader = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(reader);
    await reader.synced();
    await waitFor(() => documentText(reader.doc).includes('written after reconnect'), { message: 'edit after reconnect' });
  });

  it('restoring a page from the trash does not resurrect a subpage that was deleted on its own earlier', async () => {
    const parent = await createDocument(owner, workspaceId, 'Parent');
    const create = (title: string) =>
      owner.http.post<DocumentBody>(`/workspaces/${workspaceId}/documents`, { title, parentId: parent.id });
    const keptChild = (await create('Deleted with parent')).body;
    const earlierChild = (await create('Deleted earlier')).body;

    expect((await owner.http.delete(`/documents/${earlierChild.id}`)).status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await owner.http.delete(`/documents/${parent.id}`)).status).toBe(204);
    expect((await owner.http.post(`/documents/${parent.id}/restore`)).status).toBe(200);

    const tree = (await owner.http.get<TreeNode[]>(`/workspaces/${workspaceId}/documents/tree`)).body.map((n) => n.id);
    expect(tree).toContain(parent.id);
    expect(tree).toContain(keptChild.id);
    expect(tree).not.toContain(earlierChild.id);
    const trash = (await owner.http.get<TreeNode[]>(`/workspaces/${workspaceId}/documents/trash`)).body.map((n) => n.id);
    expect(trash).toContain(earlierChild.id);
  });
});
