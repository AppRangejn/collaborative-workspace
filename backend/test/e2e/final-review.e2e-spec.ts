import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_PAGE_DEPTH } from '../../src/constants/index.js';
import { PlanCode } from '../../src/generated/prisma/enums.js';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { createDocument, createWorkspace, type DocumentBody } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

type Inbox = Array<{ type: string; documentId: string | null; payload: { level?: string } }>;

describe('fixes from the final review', () => {
  let stack: TestStack;
  let owner: TestUser;

  beforeAll(async () => {
    stack = await startTestStack();
    owner = await registerUser(stack.http, 'Final');
  });

  afterAll(async () => {
    await stack.close();
  });

  /** Inserts a chain of `levels` pages below `parentId` directly, which is much faster than going through the API. */
  const deepChain = async (workspaceId: string, parentId: string, levels: number): Promise<string> => {
    const prisma = stack.api.get(PrismaService);
    let current = parentId;
    for (let level = 0; level < levels; level++) {
      const created = await prisma.document.create({
        data: { workspaceId, parentId: current, position: 1, title: `Level ${level}` },
        select: { id: true },
      });
      current = created.id;
    }
    return current;
  };

  it('pages cannot be created or moved deeper than MAX_PAGE_DEPTH', async () => {
    const workspace = await createWorkspace(owner, 'Deep tree');
    // The chain needs more pages than the FREE plan allows.
    await stack.api.get(PrismaService).subscription.update({ where: { workspaceId: workspace.id }, data: { plan: PlanCode.TEAM } });
    const root = await createDocument(owner, workspace.id, 'Root');
    // The root is level 1, so the last page of the chain is at level MAX_PAGE_DEPTH - 1.
    const almostDeepest = await deepChain(workspace.id, root.id, MAX_PAGE_DEPTH - 2);

    const deepest = await owner.http.post<DocumentBody>(`/workspaces/${workspace.id}/documents`, {
      title: 'Deepest',
      parentId: almostDeepest,
    });
    expect(deepest.status).toBe(201);
    const tooDeep = await owner.http.post<ApiError>(`/workspaces/${workspace.id}/documents`, {
      title: 'Too deep',
      parentId: deepest.body.id,
    });
    expect(tooDeep.status).toBe(422);
    expect(tooDeep.body.code).toBe('PAGE_TOO_DEEP');

    // A page with a subpage needs two free levels: under the last-but-one level its subpage would be too deep.
    const branch = await createDocument(owner, workspace.id, 'Branch');
    const leaf = await owner.http.post<DocumentBody>(`/workspaces/${workspace.id}/documents`, { title: 'Leaf', parentId: branch.id });
    expect(leaf.status).toBe(201);
    const movedBranch = await owner.http.post<ApiError>(`/documents/${branch.id}/move`, { parentId: almostDeepest });
    expect(movedBranch.status).toBe(422);
    expect(movedBranch.body.code).toBe('PAGE_TOO_DEEP');

    // The leaf alone fits there.
    const movedLeaf = await owner.http.post(`/documents/${leaf.body.id}/move`, { parentId: almostDeepest });
    expect(movedLeaf.status).toBe(200);
  }, 60_000);

  it('sharing a page again after an unshare notifies again, repeating the same level does not', async () => {
    const workspace = await createWorkspace(owner, 'Share notifications');
    const document = await createDocument(owner, workspace.id, 'Shared again');
    const guest = await registerUser(stack.http, 'Guest');
    const share = (level: string) => owner.http.put(`/documents/${document.id}/shares`, { email: guest.email, level });
    const sharedNotifications = async () =>
      (await guest.http.get<Inbox>('/notifications')).body.filter((n) => n.type === 'DOCUMENT_SHARED' && n.documentId === document.id);

    expect((await share('VIEW')).status).toBe(200);
    await waitFor(async () => (await sharedNotifications()).length === 1, { message: 'first share notification' });

    // Same level again: nothing new to announce.
    expect((await share('VIEW')).status).toBe(200);
    expect((await owner.http.delete(`/documents/${document.id}/shares/${guest.id}`)).status).toBe(204);
    expect((await share('VIEW')).status).toBe(200);
    const after = await waitFor(async () => {
      const notifications = await sharedNotifications();
      return notifications.length >= 2 ? notifications : undefined;
    }, { message: 'second share notification' });
    expect(after).toHaveLength(2);
    expect(after.every((n) => n.payload.level === 'VIEW')).toBe(true);
  });
});
