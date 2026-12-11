import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
});
