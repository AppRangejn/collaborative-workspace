import { describe, expect, it } from 'vitest';
import { PLAN_LIMITS } from '../../src/constants/index.js';
import { PlanCode } from '../../src/generated/prisma/enums.js';
import { metricsAccessAllowed } from '../../src/infrastructure/metrics/metrics.controller.js';
import {
  PlanLimitsService,
  type WorkspaceUsage,
} from '../../src/modules/billing/plan-limits/plan-limits.service.js';
import { NotificationsProcessor } from '../../src/modules/notifications/notifications.processor.js';

describe('metrics endpoint access', () => {
  it('is open only when no token is configured', () => {
    expect(metricsAccessAllowed(null, undefined)).toBe(true);
    expect(metricsAccessAllowed('metrics-token-0123456789', undefined)).toBe(
      false,
    );
    expect(
      metricsAccessAllowed('metrics-token-0123456789', 'Bearer wrong'),
    ).toBe(false);
    expect(
      metricsAccessAllowed(
        'metrics-token-0123456789',
        'Bearer metrics-token-0123456789',
      ),
    ).toBe(true);
  });
});

describe('switching to a smaller plan', () => {
  const service = (usage: Partial<WorkspaceUsage>) => {
    const limits = new PlanLimitsService({} as never);
    limits.getUsage = () =>
      Promise.resolve({
        plan: PlanCode.TEAM,
        limits: PLAN_LIMITS.TEAM,
        members: 1,
        pendingInvitations: 0,
        documents: 1,
        storageBytes: 0,
        ...usage,
      });
    return limits;
  };

  it('is refused while the workspace uses more than the target plan allows, with an explanation', async () => {
    const limits = service({
      members: PLAN_LIMITS.PRO.maxMembers + 2,
      documents: PLAN_LIMITS.FREE.maxDocuments + 1,
    });
    await expect(
      limits.assertUsageFits('w', PlanCode.PRO),
    ).rejects.toMatchObject({
      code: 'PLAN_DOWNGRADE_BLOCKED',
      details: { plan: PlanCode.PRO, exceeded: ['members'] },
    });
    await expect(
      limits.assertUsageFits('w', PlanCode.FREE),
    ).rejects.toMatchObject({
      details: { exceeded: ['members', 'documents'] },
    });
  });

  it('is allowed when the usage fits', async () => {
    await expect(
      service({ members: 2 }).assertUsageFits('w', PlanCode.FREE),
    ).resolves.toBeUndefined();
  });
});

describe('comment reply notifications', () => {
  it('skip thread participants who no longer have access to the page', async () => {
    const created: { userId: string }[] = [];
    const prisma = {
      document: {
        findUnique: () => Promise.resolve({ title: 'Renamed secret' }),
      },
      comment: {
        findMany: () =>
          Promise.resolve([
            { authorId: 'still-member' },
            { authorId: 'removed-member' },
            { authorId: 'actor' },
          ]),
      },
      commentMention: { findMany: () => Promise.resolve([]) },
      notification: {
        createMany: ({ data }: { data: { userId: string }[] }) => {
          created.push(...data);
          return Promise.resolve({ count: data.length });
        },
      },
    };
    const access = {
      viewersAmong: (_documentId: string, userIds: string[]) =>
        Promise.resolve(
          new Set(userIds.filter((userId) => userId !== 'removed-member')),
        ),
    };
    const processor = new NotificationsProcessor(
      prisma as never,
      {} as never,
      access as never,
    );

    await processor.process({
      name: 'notify-comment-reply',
      data: {
        commentId: 'c',
        threadId: 't',
        documentId: 'd',
        workspaceId: 'w',
        actorId: 'actor',
        excerpt: 'hi',
      },
    } as never);

    expect(created.map((row) => row.userId)).toEqual(['still-member']);
  });

  it('skip mentioned people who lost access before the job ran', async () => {
    const created: { userId: string }[] = [];
    const prisma = {
      document: { findUnique: () => Promise.resolve({ title: 'Doc' }) },
      notification: {
        createMany: ({ data }: { data: { userId: string }[] }) => {
          created.push(...data);
          return Promise.resolve({ count: data.length });
        },
      },
    };
    const access = {
      viewersAmong: (_documentId: string, userIds: string[]) =>
        Promise.resolve(new Set(userIds.filter((userId) => userId !== 'gone'))),
    };
    const processor = new NotificationsProcessor(
      prisma as never,
      {} as never,
      access as never,
    );

    await processor.process({
      name: 'notify-mention',
      data: {
        commentId: 'c',
        documentId: 'd',
        workspaceId: 'w',
        actorId: 'actor',
        userIds: ['kept', 'gone'],
        excerpt: 'hi',
      },
    } as never);

    expect(created.map((row) => row.userId)).toEqual(['kept']);
  });
});
