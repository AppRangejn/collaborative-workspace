import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../src/modules/auth/auth.service.js';
import { CommentsService } from '../../src/modules/comments/comments.service.js';
import { DocumentsService } from '../../src/modules/documents/documents.service.js';
import { SharingService } from '../../src/modules/documents/sharing.service.js';
import { WorkspacesService } from '../../src/modules/workspaces/workspaces.service.js';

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
    await service({ document: { findMany, count: () => Promise.resolve(0) } }).trash('u1', 'ws-1');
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

describe('user rows are read without the password hash wherever it is not needed', () => {
  const person = { id: 'u2', email: 'u2@example.com', name: 'U2', avatarUrl: null };
  const publicFields = ['avatarUrl', 'email', 'id', 'name'];

  it('the member list and a role change read only public user fields', async () => {
    const findMany = vi.fn((_args: { include: { user: { select: Record<string, boolean> } } }) =>
      Promise.resolve([{ user: person, role: 'EDITOR', joinedAt: new Date() }]),
    );
    const update = vi.fn((_args: { include: { user: { select: Record<string, boolean> } } }) =>
      Promise.resolve({ user: person, role: 'VIEWER', joinedAt: new Date() }),
    );
    const prisma = {
      workspaceMember: { findMany, update, findUnique: () => Promise.resolve({ role: 'EDITOR' }) },
    };
    const access = { requireMember: () => Promise.resolve('OWNER'), requireRole: () => Promise.resolve('OWNER') };
    const service = new WorkspacesService(prisma as never, access as never, { publish: () => Promise.resolve() } as never, {} as never, {} as never);

    await service.listMembers('u1', 'ws-1');
    await service.updateMemberRole('u1', 'ws-1', 'u2', { role: 'VIEWER' } as never);

    expect(Object.keys(findMany.mock.calls[0]![0].include.user.select).sort()).toEqual(publicFields);
    expect(Object.keys(update.mock.calls[0]![0].include.user.select).sort()).toEqual(publicFields);
  });

  it('the share list and sharing by email read only public user fields', async () => {
    const findMany = vi.fn((_args: { include: { user: { select: Record<string, boolean> } } }) =>
      Promise.resolve([{ user: person, level: 'VIEW', createdAt: new Date() }]),
    );
    const findUnique = vi.fn((_args: { select: Record<string, boolean> }) => Promise.resolve(person));
    const prisma = {
      documentShare: {
        findMany,
        findUnique: () => Promise.resolve(null),
        upsert: () => Promise.resolve({ level: 'VIEW', createdAt: new Date(), updatedAt: new Date() }),
      },
      user: { findUnique },
    };
    const access = { require: () => Promise.resolve({ workspaceId: 'ws-1' }), subtreeIds: () => Promise.resolve(['doc-1']) };
    const service = new SharingService(
      prisma as never,
      access as never,
      { publish: () => Promise.resolve() } as never,
      { getId: () => 'corr' } as never,
      {} as never,
      { add: () => Promise.resolve() } as never,
      {} as never,
    );

    await service.listShares('u1', 'doc-1');
    await service.upsertShare('u1', 'doc-1', { email: person.email, level: 'VIEW' } as never);

    expect(Object.keys(findMany.mock.calls[0]![0].include.user.select).sort()).toEqual(publicFields);
    expect(Object.keys(findUnique.mock.calls[0]![0].select).sort()).toEqual(publicFields);
  });

  it('refreshing tokens and reading the profile do not load the password hash', async () => {
    const findUnique = vi.fn((_args: { select: Record<string, boolean> }) => Promise.resolve(person));
    const findUniqueOrThrow = vi.fn((_args: { select: Record<string, boolean> }) => Promise.resolve(person));
    const service = new AuthService(
      { user: { findUnique, findUniqueOrThrow } } as never,
      { sign: () => Promise.resolve('access'), ttlSeconds: 900 } as never,
      { rotate: () => Promise.resolve({ userId: person.id, token: 'refresh', expiresAt: new Date() }) } as never,
      {} as never,
    );

    await service.refresh('refresh', {} as never);
    await service.me(person.id);

    expect(Object.keys(findUniqueOrThrow.mock.calls[0]![0].select).sort()).toEqual(publicFields);
    expect(Object.keys(findUnique.mock.calls[0]![0].select).sort()).toEqual(publicFields);
  });
});
