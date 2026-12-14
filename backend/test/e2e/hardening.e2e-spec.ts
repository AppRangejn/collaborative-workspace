import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendParagraph, connectCollab, documentText, type CollabClient } from './support/collab-client.js';
import { addMember, createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { freePort } from './support/ports.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

let addressCounter = 0;
const spoofedAddress = (): string => {
  addressCounter += 1;
  return `203.0.113.${addressCounter % 250}`;
};

async function postFrom(url: string, body: unknown, headers: Record<string, string> = {}): Promise<number> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': spoofedAddress(), ...headers },
    body: JSON.stringify(body),
  });
  await response.text();
  return response.status;
}

describe('hardening against the review findings', () => {
  let stack: TestStack;
  let owner: TestUser;
  const clients: CollabClient[] = [];
  const extraApps: INestApplication[] = [];

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'Hardening');
  });

  afterAll(async () => {
    for (const client of clients) client.destroy();
    for (const app of extraApps) await app.close();
    await stack.close();
  });

  it('login attempts are limited per account even when the client rotates X-Forwarded-For', async () => {
    const url = `${stack.apiUrl}/api/v1/auth/login`;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push(await postFrom(url, { email: owner.email, password: `wrong-password-${i}` }));
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);

    const other = await registerUser(stack.http, 'Unaffected');
    expect(await postFrom(url, { email: other.email, password: 'correct-horse-battery' })).toBe(200);
    expect(await postFrom(url, { email: owner.email.toUpperCase(), password: 'correct-horse-battery' })).toBe(429);
  });

  it('share link creation is limited per user even when the client rotates X-Forwarded-For', async () => {
    const workspace = await createWorkspace(owner, 'Links');
    const document = await createDocument(owner, workspace.id, 'Linked');
    const url = `${stack.apiUrl}/api/v1/documents/${document.id}/share-links`;
    const auth = { authorization: `Bearer ${owner.token}` };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push(await postFrom(url, { level: 'VIEW' }, auth));
    expect(statuses.slice(0, 10).every((status) => status === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('saving versions is limited per user and saving again without edits adds no new version', async () => {
    const workspace = await createWorkspace(owner, 'Versions');
    const document = await createDocument(owner, workspace.id, 'Versioned');
    const url = `${stack.apiUrl}/api/v1/documents/${document.id}/versions`;
    const auth = { authorization: `Bearer ${owner.token}` };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push(await postFrom(url, {}, auth));
    expect(statuses.slice(0, 10).every((status) => status === 201)).toBe(true);
    expect(statuses[10]).toBe(429);

    const versions = await owner.http.get<Array<{ reason: string }>>(`/documents/${document.id}/versions`);
    expect(versions.status).toBe(200);
    expect(versions.body.filter((version) => version.reason === 'MANUAL')).toHaveLength(1);
  });

  it('restoring a page tree from the trash cannot push the workspace over its document limit', async () => {
    const user = await registerUser(stack.http, 'Restorer');
    const workspace = await createWorkspace(user, 'Limits');
    const parent = await createDocument(user, workspace.id, 'Parent');
    const child = await user.http.post<DocumentBody>(`/workspaces/${workspace.id}/documents`, { title: 'Child', parentId: parent.id });
    expect(child.status).toBe(201);
    expect((await user.http.delete(`/documents/${parent.id}`)).status).toBe(204);

    const fillers: DocumentBody[] = [];
    for (let i = 0; i < 49; i++) fillers.push(await createDocument(user, workspace.id, `Filler ${i}`));

    const blocked = await user.http.post<ApiError>(`/documents/${parent.id}/restore`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PLAN_LIMIT_EXCEEDED');

    expect((await user.http.delete(`/documents/${fillers[0]!.id}`)).status).toBe(204);
    const restored = await user.http.post<DocumentBody>(`/documents/${parent.id}/restore`);
    expect(restored.status).toBe(200);
    const tree = await user.http.get<Array<{ id: string }>>(`/workspaces/${workspace.id}/documents/tree`);
    expect(tree.body.map((node) => node.id)).toEqual(expect.arrayContaining([parent.id, child.body.id]));
  });

  it('publishing the same page twice at once is idempotent', async () => {
    const workspace = await createWorkspace(owner, 'Publish twice');
    const document = await createDocument(owner, workspace.id, 'Twice');
    const [first, second] = await Promise.all([
      owner.http.post<{ slug: string }>(`/documents/${document.id}/publication`),
      owner.http.post<{ slug: string }>(`/documents/${document.id}/publication`),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(first.body.slug).toBe(second.body.slug);
  });

  it('deleting a workspace takes its published pages offline and revalidates them', async () => {
    const user = await registerUser(stack.http, 'Leaver');
    const workspace = await createWorkspace(user, 'Going away');
    const document = await createDocument(user, workspace.id, 'Public notes');
    const published = await user.http.post<{ slug: string }>(`/documents/${document.id}/publication`);
    expect(published.status).toBe(200);
    const slug = published.body.slug;
    expect((await stack.http.get(`/public/pages/${slug}`)).status).toBe(200);
    const before = stack.revalidation.calls.filter((call) => call.slug === slug).length;

    expect((await user.http.delete(`/workspaces/${workspace.id}`)).status).toBe(204);
    expect((await stack.http.get(`/public/pages/${slug}`)).status).toBe(404);
    await waitFor(() => stack.revalidation.calls.filter((call) => call.slug === slug).length > before, {
      message: 'revalidation of the deleted workspace page',
    });
  });

  it('a second collab instance catches up on edits that were not yet persisted when it opened the room', async () => {
    const workspace = await createWorkspace(owner, 'Two gateways');
    const document = await createDocument(owner, workspace.id, 'Shared');
    const { CollabAppModule } = await import('../../src/collab-app.module.js');
    const second = await NestFactory.create(CollabAppModule, { bufferLogs: true });
    const port = await freePort();
    await second.listen(port, '127.0.0.1');
    extraApps.push(second);

    const first = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(first);
    await first.synced();
    appendParagraph(first.doc, 'early', 'typed before the second gateway opened the room');

    const late = connectCollab(`ws://127.0.0.1:${port}/collab`, document.id, owner.token);
    clients.push(late);
    await late.synced();
    await waitFor(() => documentText(late.doc).includes('typed before the second gateway opened the room'), {
      message: 'the second gateway to receive unpersisted edits from the first',
    });

    appendParagraph(late.doc, 'late', 'typed on the second gateway');
    await waitFor(() => documentText(first.doc).includes('typed on the second gateway'), {
      message: 'edits to flow back to the first gateway',
    });

    const published = await owner.http.post<{ slug: string }>(`/documents/${document.id}/publication`);
    expect(published.status).toBe(200);
    const page = await stack.http.get<{ blocks: unknown[] }>(`/public/pages/${published.body.slug}`);
    expect(JSON.stringify(page.body.blocks)).toContain('typed before the second gateway opened the room');
    expect(JSON.stringify(page.body.blocks)).toContain('typed on the second gateway');
  });

  it('an admin cannot invite another admin, while the owner can', async () => {
    const workspace = await createWorkspace(owner, 'Invites');
    const admin = await registerUser(stack.http, 'Admin');
    await addMember(owner, workspace.id, admin, 'ADMIN');

    const byAdmin = await admin.http.post<ApiError>(`/workspaces/${workspace.id}/invitations`, {
      email: `admin-target-${Date.now()}@e2e.test`,
      role: 'ADMIN',
    });
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.code).toBe('FORBIDDEN');
    const byOwner = await owner.http.post(`/workspaces/${workspace.id}/invitations`, {
      email: `owner-target-${Date.now()}@e2e.test`,
      role: 'ADMIN',
    });
    expect(byOwner.status).toBe(201);
  });

  it('the inbox stops showing the live title of a page the recipient can no longer open', async () => {
    const workspace = await createWorkspace(owner, 'Inbox');
    const document = await createDocument(owner, workspace.id, 'Shared title');
    const outsider = await registerUser(stack.http, 'Outsider');
    expect((await owner.http.put(`/documents/${document.id}/shares`, { email: outsider.email, level: 'VIEW' })).status).toBe(200);

    type Inbox = Array<{ documentId: string | null; payload: { documentTitle?: string } }>;
    const shared = await waitFor(async () => {
      const inbox = await outsider.http.get<Inbox>('/notifications');
      return inbox.body.find((n) => n.documentId === document.id);
    }, { message: 'share notification' });
    expect(shared.payload.documentTitle).toBe('Shared title');

    expect((await owner.http.delete(`/documents/${document.id}/shares/${outsider.id}`)).status).toBe(204);
    const client = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(client);
    await client.synced();
    const title = client.doc.getText('title');
    client.doc.transact(() => {
      title.delete(0, title.length);
      title.insert(0, 'Secret new title');
    });
    await waitFor(async () => (await owner.http.get<DocumentBody>(`/documents/${document.id}`)).body.title === 'Secret new title', {
      message: 'title persisted',
    });

    const inbox = await outsider.http.get<Inbox>('/notifications');
    const after = inbox.body.find((n) => n.documentId === document.id);
    expect(after?.payload.documentTitle).toBe('Shared title');
    expect(JSON.stringify(inbox.body)).not.toContain('Secret new title');
  });
});
