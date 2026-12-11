import { beforeEach, describe, expect, it } from 'vitest';
import type { Queue } from 'bullmq';
import type { ClsService } from 'nestjs-cls';
import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';
import { BillingEventsService, type ProcessBillingEventJob } from '../../src/modules/billing/billing-events.service.js';
import { PROVIDER_EVENT_TYPES } from '../../src/modules/billing/webhook/provider-events.js';
import { signPayload, verifySignature, SIGNATURE_TOLERANCE_SECONDS } from '../../src/modules/billing/webhook/webhook-signature.js';
import { fakeDatabase, FakeTable } from './support/fake-store.js';

const SECRET = 'whsec_unit_test_secret_value_0123456789';
const WORKSPACE_ID = 'ws-1';

function setup() {
  const db = fakeDatabase({
    billingEvent: new FakeTable([['externalEventId']], () => ({
      status: 'RECEIVED',
      deliveryCount: 1,
      attempts: 0,
      lastError: null,
      processedAt: null,
    })),
    checkoutSession: new FakeTable([['externalId']]),
    subscription: new FakeTable([['workspaceId']]),
    payment: new FakeTable([['externalPaymentId']]),
  });
  db.subscription.insert({ id: 'sub-1', workspaceId: WORKSPACE_ID, plan: 'FREE', status: 'ACTIVE' });
  db.checkoutSession.insert({
    id: 'cs-row-1',
    externalId: 'cs_test_1',
    workspaceId: WORKSPACE_ID,
    plan: 'PRO',
    amountCents: 1000,
    currency: 'usd',
    status: 'OPEN',
  });

  const jobs: Array<{ data: ProcessBillingEventJob; jobId: string | undefined }> = [];
  const queue = {
    add: async (_name: string, data: ProcessBillingEventJob, options?: { jobId?: string }) => {
      if (options?.jobId && jobs.some((job) => job.jobId === options.jobId)) return;
      jobs.push({ data, jobId: options?.jobId });
    },
  };
  const cls = { isActive: () => false, getId: () => undefined };
  const service = new BillingEventsService(
    db as unknown as PrismaService,
    cls as unknown as ClsService,
    queue as unknown as Queue<ProcessBillingEventJob>,
    { webhookSecret: SECRET },
  );
  return { db, jobs, service };
}

const checkoutEvent = (eventId: string, paymentIntent = 'pi_test_1') =>
  JSON.stringify({
    id: eventId,
    type: PROVIDER_EVENT_TYPES.CHECKOUT_COMPLETED,
    created: 1_700_000_000,
    data: {
      object: {
        id: 'cs_test_1',
        payment_intent: paymentIntent,
        customer: 'cus_1',
        subscription: 'sub_ext_1',
        amount_total: 1000,
        currency: 'usd',
        metadata: { workspaceId: WORKSPACE_ID, plan: 'PRO' },
      },
    },
  });

const subscriptionDeletedEvent = (eventId: string, subscriptionId: string) =>
  JSON.stringify({
    id: eventId,
    type: PROVIDER_EVENT_TYPES.SUBSCRIPTION_DELETED,
    created: 1_700_000_100,
    data: { object: { id: subscriptionId, customer: 'cus_1', metadata: { workspaceId: WORKSPACE_ID } } },
  });

const deliver = (service: BillingEventsService, payload: string) =>
  service.receive(Buffer.from(payload), signPayload(SECRET, payload));

describe('billing webhook idempotency', () => {
  let ctx: ReturnType<typeof setup>;

  beforeEach(() => {
    ctx = setup();
  });

  it('stores a new event once and enqueues it for processing', async () => {
    const result = await deliver(ctx.service, checkoutEvent('evt_00000001'));
    expect(result).toEqual({ duplicate: false });
    expect(ctx.db.billingEvent.rows).toHaveLength(1);
    expect(ctx.jobs).toHaveLength(1);
  });

  it('a re-delivered event is detected, counted and not stored twice', async () => {
    const payload = checkoutEvent('evt_00000002');
    await deliver(ctx.service, payload);
    const second = await deliver(ctx.service, payload);
    const third = await deliver(ctx.service, payload);

    expect(second).toEqual({ duplicate: true });
    expect(third).toEqual({ duplicate: true });
    expect(ctx.db.billingEvent.rows).toHaveLength(1);
    expect(ctx.db.billingEvent.rows[0]).toMatchObject({ deliveryCount: 3 });
  });

  it('a re-delivery of an event that is still pending is re-enqueued under a new job id', async () => {
    const payload = checkoutEvent('evt_00000003');
    await deliver(ctx.service, payload);
    await deliver(ctx.service, payload);
    expect(ctx.jobs.map((job) => job.jobId)).toEqual([
      expect.stringMatching(/_1$/),
      expect.stringMatching(/_2$/),
    ]);
  });

  it('processing the same event twice applies the plan change and payment exactly once', async () => {
    await deliver(ctx.service, checkoutEvent('evt_00000004'));
    const id = ctx.jobs[0]!.data.billingEventId;

    await expect(ctx.service.process(id)).resolves.toBe('processed');
    await expect(ctx.service.process(id)).resolves.toBe('already-processed');

    expect(ctx.db.payment.rows).toHaveLength(1);
    expect(ctx.db.subscription.rows[0]).toMatchObject({ plan: 'PRO', status: 'ACTIVE', externalSubscriptionId: 'sub_ext_1' });
    expect(ctx.db.checkoutSession.rows[0]).toMatchObject({ status: 'COMPLETED' });
    expect(ctx.db.billingEvent.rows[0]).toMatchObject({ status: 'PROCESSED', attempts: 1 });
    expect(ctx.db.queries.some((q) => q.includes('FOR UPDATE'))).toBe(true);
  });

  it('a re-delivery after successful processing is acknowledged without re-processing', async () => {
    const payload = checkoutEvent('evt_00000005');
    await deliver(ctx.service, payload);
    await ctx.service.process(ctx.jobs[0]!.data.billingEventId);

    await expect(deliver(ctx.service, payload)).resolves.toEqual({ duplicate: true });
    expect(ctx.jobs).toHaveLength(1);
    expect(ctx.db.payment.rows).toHaveLength(1);
  });

  it('two different events for the same payment record a single payment', async () => {
    await deliver(ctx.service, checkoutEvent('evt_00000006', 'pi_same'));
    await deliver(ctx.service, checkoutEvent('evt_00000007', 'pi_same'));
    for (const job of ctx.jobs) await ctx.service.process(job.data.billingEventId);

    expect(ctx.db.payment.rows).toHaveLength(1);
    expect(ctx.db.billingEvent.rows.every((row) => row.status === 'PROCESSED')).toBe(true);
  });

  it('two payments for the same checkout session charge and change the plan only once', async () => {
    await deliver(ctx.service, checkoutEvent('evt_00000011', 'pi_first'));
    await deliver(ctx.service, checkoutEvent('evt_00000012', 'pi_second'));
    for (const job of ctx.jobs) await ctx.service.process(job.data.billingEventId);

    expect(ctx.db.payment.rows).toHaveLength(1);
    expect(ctx.db.payment.rows[0]).toMatchObject({ externalPaymentId: 'pi_first' });
    expect(ctx.db.checkoutSession.rows[0]).toMatchObject({ status: 'COMPLETED' });
    expect(ctx.db.billingEvent.rows.every((row) => row.status === 'PROCESSED')).toBe(true);
  });

  it('a failed processing attempt is rolled back, marked FAILED and succeeds on retry', async () => {
    ctx.db.checkoutSession.rows = [];
    await deliver(ctx.service, checkoutEvent('evt_00000008'));
    const id = ctx.jobs[0]!.data.billingEventId;

    await expect(ctx.service.process(id)).rejects.toThrow(/Unknown checkout session/);
    expect(ctx.db.billingEvent.rows[0]).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect(ctx.db.payment.rows).toHaveLength(0);
    expect(ctx.db.subscription.rows[0]).toMatchObject({ plan: 'FREE' });

    ctx.db.checkoutSession.insert({
      id: 'cs-row-1',
      externalId: 'cs_test_1',
      workspaceId: WORKSPACE_ID,
      plan: 'PRO',
      amountCents: 1000,
      currency: 'usd',
      status: 'OPEN',
    });
    await expect(ctx.service.process(id)).resolves.toBe('processed');
    expect(ctx.db.billingEvent.rows[0]).toMatchObject({ status: 'PROCESSED', attempts: 2, lastError: null });
  });

  it('a subscription.deleted event for the current subscription downgrades the workspace to FREE', async () => {
    await deliver(ctx.service, checkoutEvent('evt_00000020'));
    await ctx.service.process(ctx.jobs[0]!.data.billingEventId);
    await deliver(ctx.service, subscriptionDeletedEvent('evt_00000021', 'sub_ext_1'));
    await expect(ctx.service.process(ctx.jobs[1]!.data.billingEventId)).resolves.toBe('processed');
    expect(ctx.db.subscription.rows[0]).toMatchObject({ plan: 'FREE', externalSubscriptionId: null });
  });

  it('a late subscription.deleted event for an older subscription does not downgrade the current plan', async () => {
    await deliver(ctx.service, checkoutEvent('evt_00000022'));
    await ctx.service.process(ctx.jobs[0]!.data.billingEventId);
    await deliver(ctx.service, subscriptionDeletedEvent('evt_00000023', 'sub_ext_old'));
    await expect(ctx.service.process(ctx.jobs[1]!.data.billingEventId)).resolves.toBe('processed');
    expect(ctx.db.subscription.rows[0]).toMatchObject({ plan: 'PRO', externalSubscriptionId: 'sub_ext_1' });
  });

  it('unknown event types are acknowledged and ignored', async () => {
    const payload = JSON.stringify({ id: 'evt_00000009', type: 'invoice.created', created: 1, data: { object: {} } });
    await deliver(ctx.service, payload);
    await expect(ctx.service.process(ctx.jobs[0]!.data.billingEventId)).resolves.toBe('ignored');
    expect(ctx.db.subscription.rows[0]).toMatchObject({ plan: 'FREE' });
  });

  it('rejects unsigned, tampered or malformed deliveries without storing them', async () => {
    const payload = checkoutEvent('evt_00000010');
    await expect(ctx.service.receive(Buffer.from(payload), undefined)).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' });
    await expect(
      ctx.service.receive(Buffer.from(payload.replace('"PRO"', '"TEAM"')), signPayload(SECRET, payload)),
    ).rejects.toMatchObject({ code: 'WEBHOOK_SIGNATURE_INVALID' });
    await expect(deliver(ctx.service, '{"id":"nope"}')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(ctx.db.billingEvent.rows).toHaveLength(0);
  });
});

describe('webhook signature', () => {
  const payload = '{"id":"evt_1"}';
  const now = 1_800_000_000;

  it('accepts a valid signature inside the tolerance window', () => {
    expect(verifySignature(SECRET, payload, signPayload(SECRET, payload, now), now + 10)).toBe(true);
  });

  it('rejects a wrong secret, a stale timestamp and garbage headers', () => {
    expect(verifySignature(SECRET, payload, signPayload('other-secret', payload, now), now)).toBe(false);
    expect(
      verifySignature(SECRET, payload, signPayload(SECRET, payload, now), now + SIGNATURE_TOLERANCE_SECONDS + 1),
    ).toBe(false);
    expect(verifySignature(SECRET, payload, 't=abc,v1=00', now)).toBe(false);
    expect(verifySignature(SECRET, payload, '', now)).toBe(false);
  });
});
