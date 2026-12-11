import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { createDocument, createWorkspace } from './support/fixtures.js';
import type { ApiError } from './support/http-client.js';
import { startTestStack, type TestStack } from './support/test-app.js';
import { registerUser, type TestUser } from './support/users.js';
import { waitFor } from './support/wait-for.js';

interface OverviewBody {
  plan: string;
  limits: { maxMembers: number; maxDocuments: number };
  usage: { members: number; pendingInvitations: number; documents: number };
  payments: Array<{ id: string; plan: string; status: string }>;
}

interface CheckoutBody {
  id: string;
  status: string;
  plan: string;
}

interface DeliveryBody {
  eventId: string;
  delivered: boolean;
  status: number;
}

describe('mock billing: checkout, webhook processing and re-delivery', () => {
  let stack: TestStack;
  let admin: TestUser;
  let workspaceId: string;
  let eventId: string;

  beforeAll(async () => {
    stack = await startTestStack();
    admin = await registerUser(stack.http, 'Billing');
    workspaceId = (await createWorkspace(admin, 'Paid team')).id;
  });

  afterAll(async () => {
    await stack.close();
  });

  it('a new workspace starts on FREE and its limits are enforced on the server', async () => {
    const overview = await admin.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`);
    expect(overview.body.plan).toBe('FREE');

    const invites = [];
    for (let i = 0; i < overview.body.limits.maxMembers; i++) {
      invites.push(
        await admin.http.post<ApiError>(`/workspaces/${workspaceId}/invitations`, {
          email: `limit-${i}-${workspaceId}@e2e.test`,
          role: 'EDITOR',
        }),
      );
    }
    const statuses = invites.map((response) => response.status);
    expect(statuses.slice(0, overview.body.limits.maxMembers - 1).every((s) => s === 201)).toBe(true);
    const rejected = invites.at(-1)!;
    expect(rejected.status).toBe(403);
    expect(rejected.body.code).toBe('PLAN_LIMIT_EXCEEDED');
  });

  it('paying a checkout session delivers a signed webhook that upgrades the plan', async () => {
    const checkout = await admin.http.post<CheckoutBody>(`/workspaces/${workspaceId}/billing/checkout`, { plan: 'PRO' });
    expect(checkout.status).toBe(201);
    expect(checkout.body.status).toBe('OPEN');

    const paid = await admin.http.post<DeliveryBody>(`/billing/checkout-sessions/${checkout.body.id}/pay`);
    expect(paid.status).toBe(200);
    expect(paid.body.delivered).toBe(true);
    eventId = paid.body.eventId;

    const overview = await waitFor(
      async () => {
        const response = await admin.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`);
        return response.body.plan === 'PRO' && response.body.payments.length > 0 ? response.body : null;
      },
      { message: 'plan upgraded to PRO' },
    );
    expect(overview.payments).toHaveLength(1);

    const session = await admin.http.get<CheckoutBody>(`/billing/checkout-sessions/${checkout.body.id}`);
    expect(session.body.status).toBe('COMPLETED');
    const again = await admin.http.post<ApiError>(`/billing/checkout-sessions/${checkout.body.id}/pay`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('CHECKOUT_SESSION_INVALID');
  });

  it('re-delivering the same webhook event is acknowledged as a duplicate and changes nothing', async () => {
    const prisma = stack.api.get(PrismaService);
    const before = await prisma.billingEvent.findUniqueOrThrow({ where: { externalEventId: eventId } });

    for (let i = 0; i < 3; i++) {
      const response = await admin.http.post<DeliveryBody>(`/billing/mock-provider/events/${eventId}/redeliver`);
      expect(response.status).toBe(200);
      expect(response.body.delivered).toBe(true);
    }

    const after = await prisma.billingEvent.findUniqueOrThrow({ where: { externalEventId: eventId } });
    expect(after.deliveryCount).toBe(before.deliveryCount + 3);
    expect(after.status).toBe('PROCESSED');
    expect(await prisma.payment.count({ where: { workspaceId } })).toBe(1);
    const overview = await admin.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`);
    expect(overview.body.plan).toBe('PRO');
    expect(overview.body.payments).toHaveLength(1);
  });

  it('the webhook endpoint rejects unsigned requests', async () => {
    const response = await fetch(`${stack.apiUrl}/api/v1/billing/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'evt_forged000001', type: 'checkout.session.completed', data: { object: {} } }),
    });
    expect(response.status).toBe(400);
  });

  it('cancelling downgrades to FREE through the same webhook pipeline', async () => {
    const response = await admin.http.post<DeliveryBody>(`/workspaces/${workspaceId}/billing/cancel`);
    expect(response.status).toBe(200);
    await waitFor(
      async () => (await admin.http.get<OverviewBody>(`/workspaces/${workspaceId}/billing`)).body.plan === 'FREE',
      { message: 'downgraded to FREE' },
    );
    const doc = await createDocument(admin, workspaceId, 'still allowed');
    expect(doc.id).toBeTruthy();
  });
});
