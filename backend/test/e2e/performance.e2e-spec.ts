import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTERNAL_SECRET_HEADER, QUEUES, SEARCH_INDEX_DEBOUNCE_MS, THROTTLE } from '../../src/constants/index.js';
import { ContentChangeNotifier } from '../../src/modules/collab-gateway/persistence/content-change.notifier.js';
import { createDocument, createWorkspace } from './support/fixtures.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';

interface PublicationBody {
  slug: string;
}

const statusesOf = async (url: string, count: number, headers: Record<string, string>): Promise<Map<number, number>> => {
  const statuses = new Map<number, number>();
  for (let start = 0; start < count; start += 25) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(25, count - start) }, async () => (await fetch(url, { headers })).status),
    );
    for (const status of batch) statuses.set(status, (statuses.get(status) ?? 0) + 1);
  }
  return statuses;
};

describe('performance fixes', () => {
  let stack: TestStack;
  let owner: TestUser;
  let slug: string;

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'Perf');
    const workspaceId = (await createWorkspace(owner, 'Performance')).id;
    const document = await createDocument(owner, workspaceId, 'Popular page');
    const published = await owner.http.post<PublicationBody>(`/documents/${document.id}/publication`);
    expect(published.status).toBe(200);
    slug = published.body.slug;
  });

  afterAll(async () => {
    await stack.close();
  });

  it('the Next server reading public pages is not limited by the shared per-IP throttle, anonymous clients still are', async () => {
    const url = `${stack.apiUrl}/api/v1/public/pages/${slug}`;
    const address = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
    const requests = THROTTLE.DEFAULT.limit + 20;
    const secret = process.env.FRONTEND_REVALIDATE_SECRET ?? '';

    const internal = await statusesOf(url, requests, { 'x-forwarded-for': address, [INTERNAL_SECRET_HEADER]: secret });
    expect(internal.get(200)).toBe(requests);

    const forged = await statusesOf(url, 5, { 'x-forwarded-for': address, [INTERNAL_SECRET_HEADER]: 'not-the-secret' });
    const anonymous = await statusesOf(url, requests, { 'x-forwarded-for': address });
    expect((forged.get(200) ?? 0) + (anonymous.get(200) ?? 0)).toBe(THROTTLE.DEFAULT.limit);
    expect(anonymous.get(429)).toBe(requests + 5 - THROTTLE.DEFAULT.limit);
  });

  it('a burst of edits schedules one search indexing job per window and a later edit is not lost', async () => {
    const notifier = stack.api.get(ContentChangeNotifier);
    const queue = stack.api.get<Queue>(getQueueToken(QUEUES.SEARCH_INDEX));
    const documentId = randomUUID();
    const jobsFor = async () =>
      (await queue.getJobs(['delayed', 'waiting', 'active', 'completed', 'failed'])).filter((job) => job.data.documentId === documentId);

    for (let edit = 0; edit < 10; edit++) await notifier.enqueueIndex(documentId);
    expect(await jobsFor()).toHaveLength(1);

    await new Promise((resolve) => setTimeout(resolve, SEARCH_INDEX_DEBOUNCE_MS));
    await notifier.enqueueIndex(documentId);
    expect(await jobsFor()).toHaveLength(2);
  }, SEARCH_INDEX_DEBOUNCE_MS + 20_000);
});
