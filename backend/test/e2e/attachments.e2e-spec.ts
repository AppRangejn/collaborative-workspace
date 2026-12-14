import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { AttachmentsCleanupService } from '../../src/modules/documents/attachments-cleanup.service.js';
import { connectCollab, type CollabClient } from './support/collab-client.js';
import { addMember, createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface UploadBody {
  attachment: { id: string; status: string; sizeBytes: number };
  uploadUrl: string;
  uploadHeaders: Record<string, string>;
}

interface OverviewBody {
  usage: { storageBytes: number };
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('image attachments through MinIO presigned URLs', () => {
  let stack: TestStack;
  let owner: TestUser;
  let viewer: TestUser;
  let workspaceId: string;
  let document: DocumentBody;
  let upload: UploadBody;
  const clients: CollabClient[] = [];
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MINUTE_MS = 60 * 1000;

  const uploadImage = async (): Promise<string> => {
    const created = await owner.http.post<UploadBody>(`/documents/${document.id}/attachments`, {
      fileName: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(created.status).toBe(201);
    const stored = await fetch(created.body.uploadUrl, { method: 'PUT', headers: created.body.uploadHeaders, body: PNG });
    expect(stored.status).toBe(200);
    expect((await owner.http.post(`/attachments/${created.body.attachment.id}/complete`)).status).toBe(200);
    return created.body.attachment.id;
  };

  const storageBytes = async (): Promise<number> =>
    (await owner.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`)).body.usage.storageBytes;

  beforeAll(async () => {
    stack = await startTestStack();
    [owner, viewer] = await Promise.all([registerUser(stack.http, 'Owner'), registerUser(stack.http, 'Viewer')]);
    workspaceId = (await createWorkspace(owner, 'Files')).id;
    document = await createDocument(owner, workspaceId, 'With image');
    await addMember(owner, workspaceId, viewer, 'VIEWER');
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

  it('rejects files that are not allowed images or are too large', async () => {
    const svg = await owner.http.post<ApiError>(`/documents/${document.id}/attachments`, {
      fileName: 'x.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: 10,
    });
    expect(svg.status).toBe(400);
    const huge = await owner.http.post<ApiError>(`/documents/${document.id}/attachments`, {
      fileName: 'big.png',
      mimeType: 'image/png',
      sizeBytes: 11 * 1024 * 1024,
    });
    expect(huge.status).toBe(400);
  });

  it('a Viewer cannot upload', async () => {
    const response = await viewer.http.post<ApiError>(`/documents/${document.id}/attachments`, {
      fileName: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(response.status).toBe(403);
  });

  it('completing before the file is uploaded is refused', async () => {
    const created = await owner.http.post<UploadBody>(`/documents/${document.id}/attachments`, {
      fileName: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(created.status).toBe(201);
    upload = created.body;
    const early = await owner.http.post<ApiError>(`/attachments/${upload.attachment.id}/complete`);
    expect(early.status).toBe(422);
  });

  it('uploads straight to storage with the presigned URL, then completes and counts storage', async () => {
    const stored = await fetch(upload.uploadUrl, { method: 'PUT', headers: upload.uploadHeaders, body: PNG });
    expect(stored.status).toBe(200);

    const completed = await owner.http.post<{ status: string }>(`/attachments/${upload.attachment.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.status).toBe('UPLOADED');
    const again = await owner.http.post<{ status: string }>(`/attachments/${upload.attachment.id}/complete`);
    expect(again.status).toBe(200);

    const overview = await owner.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`);
    expect(overview.body.usage.storageBytes).toBe(PNG.length);
  });

  it('members with view access get a short-lived download URL, outsiders do not', async () => {
    const link = await viewer.http.get<{ url: string }>(`/attachments/${upload.attachment.id}/url`);
    expect(link.status).toBe(200);
    const downloaded = await fetch(link.body.url);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(PNG)).toBe(true);

    const outsider = await registerUser(stack.http, 'Outsider');
    expect((await outsider.http.get<ApiError>(`/attachments/${upload.attachment.id}/url`)).status).toBe(404);
  });

  it('the storage cleanup frees files no page or version refers to, and keeps referenced ones', async () => {
    const referenced = await uploadImage();
    const editor = connectCollab(stack.collabUrl, document.id, owner.token);
    clients.push(editor);
    await editor.synced();
    const image = new Y.XmlElement('image');
    image.setAttribute('blockId', 'img1');
    image.setAttribute('attachmentId', referenced);
    image.setAttribute('alt', 'pixel');
    const fragment = editor.doc.getXmlFragment('content');
    fragment.insert(fragment.length, [image]);
    await waitFor(async () => {
      const page = await owner.http.get<{ contentVersion: number }>(`/documents/${document.id}`);
      return page.body.contentVersion > document.contentVersion;
    }, { message: 'the image block to be persisted' });
    expect(await storageBytes()).toBe(PNG.length * 2);

    const cleanup = stack.api.get(AttachmentsCleanupService);
    const result = await cleanup.run(Date.now() + DAY_MS + MINUTE_MS);
    expect(result.removedAttachments).toBeGreaterThanOrEqual(1);
    expect(result.freedBytes).toBeGreaterThanOrEqual(PNG.length);
    expect(await storageBytes()).toBe(PNG.length);
    expect((await owner.http.get<ApiError>(`/attachments/${upload.attachment.id}/url`)).status).toBe(404);
    expect((await owner.http.get(`/attachments/${referenced}/url`)).status).toBe(200);
  });

  it('refuses to complete an upload whose bytes are not the declared image type', async () => {
    const html = Buffer.from('<html><script>alert(document.cookie)</script></html>');
    const created = await owner.http.post<UploadBody>(`/documents/${document.id}/attachments`, {
      fileName: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: html.length,
    });
    expect(created.status).toBe(201);
    const stored = await fetch(created.body.uploadUrl, { method: 'PUT', headers: created.body.uploadHeaders, body: html });
    expect(stored.status).toBe(200);

    const before = await storageBytes();
    const complete = await owner.http.post<ApiError>(`/attachments/${created.body.attachment.id}/complete`);
    expect(complete.status).toBe(422);
    expect(complete.body.code).toBe('ATTACHMENT_INVALID');
    expect(await storageBytes()).toBe(before);
    expect((await owner.http.get<ApiError>(`/attachments/${created.body.attachment.id}/url`)).status).toBe(404);
  });

  it('unfinished uploads reserve plan storage until they expire and are cleaned up', async () => {
    const tenMb = 10 * 1024 * 1024;
    const reserve = () =>
      owner.http.post<ApiError>(`/documents/${document.id}/attachments`, { fileName: 'big.png', mimeType: 'image/png', sizeBytes: tenMb });
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await reserve()).status);
    expect(statuses.slice(0, 9).every((status) => status === 201)).toBe(true);
    const over = statuses[9] === 403 ? statuses[9] : (await reserve()).status;
    expect(over).toBe(403);

    const result = await stack.api.get(AttachmentsCleanupService).run(Date.now() + 16 * MINUTE_MS);
    expect(result.expiredUploads).toBeGreaterThanOrEqual(9);
    expect((await reserve()).status).toBe(201);
  });
});
