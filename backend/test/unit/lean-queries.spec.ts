import { describe, expect, it, vi } from 'vitest';
import { CommentsService } from '../../src/modules/comments/comments.service.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';

const DOC = 'doc-1';

describe('mentions in comments', () => {
  it('checks access of all mentioned people with one batched call and drops those without access', async () => {
    const access = {
      require: vi.fn(() => Promise.resolve({ workspaceId: 'ws-1', permissions: { canComment: true } })),
      resolve: vi.fn(),
      viewersAmong: vi.fn((_documentId: string, ids: string[]) => Promise.resolve(new Set(ids.filter((id) => id !== 'outsider')))),
    };
    const created = vi.fn((args: { data: { mentions: { create: { userId: string }[] } } }) =>
      Promise.resolve({
        id: 'c1',
        threadId: 't1',
        authorId: 'author',
        body: 'hi',
        createdAt: new Date(),
        editedAt: null,
        deletedAt: null,
        author: { id: 'author', name: 'A' },
        mentions: args.data.mentions.create.map((m) => ({ user: { id: m.userId, name: m.userId } })),
      }),
    );
    const prisma = {
      commentThread: { findUnique: vi.fn(() => Promise.resolve({ id: 't1', documentId: DOC })) },
      comment: { create: created },
      notification: { createMany: vi.fn(() => Promise.resolve({ count: 0 })) },
    };
    const service = new CommentsService(prisma as never, access as never, { getId: () => 'corr' } as never, { add: vi.fn(() => Promise.resolve()) } as never);

    const ids = Array.from({ length: 15 }, (_, i) => `member-${i}`);
    await service.reply('author', 't1', { body: 'hi', mentionedUserIds: [...ids, 'outsider', 'author', 'member-0'] } as never);

    expect(access.viewersAmong).toHaveBeenCalledTimes(1);
    expect(access.viewersAmong).toHaveBeenCalledWith(DOC, [...ids, 'outsider']);
    expect(access.resolve).not.toHaveBeenCalled();
    expect(created.mock.calls[0]![0].data.mentions.create.map((m) => m.userId)).toEqual(ids);
  });
});

describe('document lists read only the columns they show', () => {
  function service(prisma: object) {
    return new DocumentsService(
      prisma as never,
      {} as never,
      { requireRole: () => Promise.resolve('EDITOR'), requireMember: () => Promise.resolve('EDITOR') } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('trash does not load page contents', async () => {
    const findMany = vi.fn((_args: { select?: Record<string, unknown> }) => Promise.resolve([]));
    await service({ document: { findMany } }).trash('u1', 'ws-1');
    const select = findMany.mock.calls[0]![0].select;
    expect(select).toBeDefined();
    expect(select).not.toHaveProperty('contentText');
    expect(select).not.toHaveProperty('contentBlocks');
  });

  it('shared-with-me does not load page contents', async () => {
    const findMany = vi.fn((_args: { select?: { document?: { select?: Record<string, unknown> } } }) => Promise.resolve([]));
    await service({ documentShare: { findMany }, workspaceMember: { findMany: () => Promise.resolve([]) } }).sharedWithMe('u1');
    const select = findMany.mock.calls[0]![0].select?.document?.select;
    expect(select).toBeDefined();
    expect(select).not.toHaveProperty('contentText');
    expect(select).not.toHaveProperty('contentBlocks');
  });
});
