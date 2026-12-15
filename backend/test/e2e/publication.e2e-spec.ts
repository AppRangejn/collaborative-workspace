import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendParagraph, connectCollab, type CollabClient } from './support/collab-client.js';
import { createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { HttpClient } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface PublicationBody {
  slug: string;
  url: string;
  publishedAt: string;
}

interface PublicPageBody {
  slug: string;
  title: string;
  description: string;
  contentVersion: number;
  blocks: Array<{ type: string; content?: Array<{ text: string }> }>;
}

const pageText = (page: PublicPageBody): string =>
  page.blocks.map((block) => (block.content ?? []).map((run) => run.text).join('')).join('\n');

describe('publish → public page is served with up-to-date content', () => {
  let stack: TestStack;
  let owner: TestUser;
  let anonymous: HttpClient;
  let document: DocumentBody;
  let editor: CollabClient;
  let slug: string;

  beforeAll(async () => {
    stack = await startTestStack();
    anonymous = new HttpClient(`${stack.apiUrl}/api/v1`);
    owner = await registerUser(stack.http, 'Publisher');
    const workspaceId = (await createWorkspace(owner, 'Blog')).id;
    document = await createDocument(owner, workspaceId, 'Release notes');
    editor = connectCollab(stack.collabUrl, document.id, owner.token);
    await editor.synced();
  });

  afterAll(async () => {
    editor.destroy();
    await stack.close();
  });

  it('publishing flushes unsaved collaborative changes before the page goes live', async () => {
    appendParagraph(editor.doc, 'b1', 'First version');
    await new Promise((resolve) => setTimeout(resolve, 100));

    const published = await owner.http.post<PublicationBody>(`/documents/${document.id}/publication`);
    expect(published.status).toBe(200);
    slug = published.body.slug;
    expect(slug).toMatch(/^release-notes-[0-9a-f]{6}$/);

    const page = await anonymous.get<PublicPageBody>(`/public/pages/${slug}`);
    expect(page.status).toBe(200);
    expect((await anonymous.head(`/public/pages/${slug}`)).status).toBe(200);
    expect(page.body.title).toBe('Release notes');
    expect(pageText(page.body)).toContain('First version');
  });

  it('the frontend is asked to revalidate the page on publish with the shared secret', async () => {
    const call = await waitFor(() => stack.revalidation.calls.find((c) => c.slug === slug), {
      message: 'revalidation on publish',
    });
    expect(call.secret).toBe(process.env.FRONTEND_REVALIDATE_SECRET);
  });

  it('editing a published document updates the public page and triggers on-demand revalidation', async () => {
    const callsBefore = stack.revalidation.calls.length;
    const before = await anonymous.get<PublicPageBody>(`/public/pages/${slug}`);

    appendParagraph(editor.doc, 'b2', 'Second version');

    const page = await waitFor(
      async () => {
        const response = await anonymous.get<PublicPageBody>(`/public/pages/${slug}`);
        return pageText(response.body).includes('Second version') ? response.body : null;
      },
      { message: 'public page shows the edit', timeoutMs: 15_000 },
    );
    expect(page.contentVersion).toBeGreaterThan(before.body.contentVersion);
    await waitFor(() => stack.revalidation.calls.slice(callsBefore).some((c) => c.slug === slug), {
      message: 'revalidation after edit',
      timeoutMs: 15_000,
    });
  });

  it('unpublishing removes the public page and revalidates it', async () => {
    const callsBefore = stack.revalidation.calls.length;
    const response = await owner.http.delete(`/documents/${document.id}/publication`);
    expect(response.status).toBe(204);

    const page = await anonymous.get<ApiError>(`/public/pages/${slug}`);
    expect(page.status).toBe(404);
    // The Next.js middleware probes existence with HEAD to answer unknown slugs with a real 404.
    expect((await anonymous.head(`/public/pages/${slug}`)).status).toBe(404);
    await waitFor(() => stack.revalidation.calls.slice(callsBefore).some((c) => c.slug === slug), {
      message: 'revalidation on unpublish',
    });
  });
});
