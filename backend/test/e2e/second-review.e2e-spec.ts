import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { AttachmentsCleanupService } from '../../src/modules/documents/attachments-cleanup.service.js';
import { connectCollab, type CollabClient } from './support/collab-client.js';
import { addMember, createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { nextClientAddress, registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface UploadBody {
  attachment: { id: string };
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('fixes from the second review', () => {
  let stack: TestStack;
  let owner: TestUser;
  let workspaceId: string;
  let document: DocumentBody;
  const clients: CollabClient[] = [];

  const startUpload = async (): Promise<UploadBody> => {
    const created = await owner.http.post<UploadBody>(`/documents/${document.id}/attachments`, {
      fileName: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(created.status).toBe(201);
    return created.body;
  };

  const uploadImage = async (): Promise<UploadBody> => {
    const upload = await startUpload();
    expect((await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.uploadHeaders, body: PNG })).status).toBe(200);
    expect((await owner.http.post(`/attachments/${upload.attachment.id}/complete`)).status).toBe(200);
    return upload;
  };

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'Second');
    workspaceId = (await createWorkspace(owner, 'Second review')).id;
    document = await createDocument(owner, workspaceId, 'Second review page');
    await waitFor(async () => (await fetch(`${new URL(stack.apiUrl).origin}/health`)).status === 200, {
      timeoutMs: 20_000,
      intervalMs: 500,
      message: 'storage to become ready',
    });
  });

  afterAll(async () => {
    for (const client of clients) client.destroy();
    await stack.close();
  });

  it('a flood of failed logins against random accounts does not lock out other users', async () => {
    const attempts = Array.from({ length: 320 }, (_, i) => i);
    for (let start = 0; start < attempts.length; start += 20) {
      const batch = attempts.slice(start, start + 20).map((i) =>
        stack.http
          .withHeaders({ 'x-forwarded-for': nextClientAddress() })
          .post<ApiError>('/auth/login', { email: `nobody-${i}@e2e.test`, password: 'wrong-password' }),
      );
      for (const response of await Promise.all(batch)) expect(response.status).toBe(401);
    }
    const login = await stack.http.post('/auth/login', { email: owner.email, password: 'correct-horse-battery' });
    expect(login.status).toBe(200);
  }, 120_000);

  it('registration is limited per client, so one client cannot block sign-ups for everyone', async () => {
    const attacker = stack.http.withHeaders({ 'x-forwarded-for': nextClientAddress() });
    const register = (client: typeof attacker, i: number) =>
      client.post<ApiError>('/auth/register', { email: `flood-${i}-${Date.now()}@e2e.test`, password: 'correct-horse-battery', name: 'Flood' });
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await register(attacker, i)).status);
    expect(statuses.slice(0, 10).every((status) => status === 201)).toBe(true);
    expect(statuses[10]).toBe(429);

    const someoneElse = await register(stack.http.withHeaders({ 'x-forwarded-for': nextClientAddress() }), 99);
    expect(someoneElse.status).toBe(201);
  });

  it('re-using the upload URL after completion cannot replace the checked image', async () => {
    const upload = await uploadImage();
    const forged = Buffer.alloc(PNG.length, 0x3c);
    await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.uploadHeaders, body: forged });

    const link = await owner.http.get<{ url: string }>(`/attachments/${upload.attachment.id}/url`);
    const served = Buffer.from(await (await fetch(link.body.url)).arrayBuffer());
    expect(served.equals(PNG)).toBe(true);

    const result = await stack.api.get(AttachmentsCleanupService).run(Date.now() + 20 * 60 * 1000);
    expect(result.orphanUploads).toBeGreaterThanOrEqual(1);
    const again = await owner.http.get<{ url: string }>(`/attachments/${upload.attachment.id}/url`);
    expect(Buffer.from(await (await fetch(again.body.url)).arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('a published page serves only images that are still in its content', async () => {
    const shown = await uploadImage();
    const removed = await uploadImage();
    const editor = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(editor);
    await editor.synced();
    const image = new Y.XmlElement('image');
    image.setAttribute('blockId', 'shown');
    image.setAttribute('attachmentId', shown.attachment.id);
    image.setAttribute('alt', 'shown');
    const fragment = editor.doc.getXmlFragment('content');
    fragment.insert(fragment.length, [image]);
    await waitFor(async () => {
      const page = await owner.http.get<{ contentVersion: number }>(`/documents/${document.id}`);
      return page.body.contentVersion > document.contentVersion;
    }, { message: 'the image block to be persisted' });

    const published = await owner.http.post<{ slug: string }>(`/documents/${document.id}/publication`);
    expect(published.status).toBe(200);
    const publicImage = (id: string) =>
      fetch(`${stack.apiUrl}/api/v1/public/pages/${published.body.slug}/attachments/${id}`, { redirect: 'manual' });
    expect((await publicImage(shown.attachment.id)).status).toBe(302);
    expect((await publicImage(removed.attachment.id)).status).toBe(404);
  });

  it('a plan downgrade is refused while the workspace uses more than the smaller plan allows', async () => {
    const big = (await createWorkspace(owner, 'Downgrade')).id;
    const checkout = await owner.http.post<{ id: string }>(`/workspaces/${big}/billing/checkout`, { plan: 'PRO' });
    expect(checkout.status).toBe(201);
    expect((await owner.http.post(`/billing/checkout-sessions/${checkout.body.id}/pay`)).status).toBe(200);
    await waitFor(async () => (await owner.http.get<{ plan: string }>(`/workspaces/${big}/billing`)).body.plan === 'PRO', {
      message: 'the PRO plan to be applied',
    });

    for (let i = 0; i < 3; i++) await addMember(owner, big, await registerUser(stack.http, `Member${i}`), 'VIEWER');
    const cancel = await owner.http.post<ApiError>(`/workspaces/${big}/billing/cancel`);
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe('PLAN_DOWNGRADE_BLOCKED');
    expect(String(cancel.body.message)).toContain('4 members');
    expect((await owner.http.get<{ plan: string }>(`/workspaces/${big}/billing`)).body.plan).toBe('PRO');
  });

  it('metrics stay readable when no token is configured for the environment', async () => {
    const response = await fetch(`${stack.apiUrl}/metrics`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('process_cpu');
  });
});
