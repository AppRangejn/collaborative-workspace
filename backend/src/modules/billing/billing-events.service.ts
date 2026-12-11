import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import { billingConfig } from '../../config/index.js';
import { AppException, ErrorCode } from '../../common/exceptions/index.js';
import { JOBS, QUEUES } from '../../constants/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  BillingEventStatus,
  CheckoutSessionStatus,
  PaymentStatus,
  PlanCode,
  SubscriptionStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { CheckoutCompletedObject, parseProviderEvent, PROVIDER_EVENT_TYPES, SubscriptionDeletedObject } from './webhook/provider-events.js';
import { verifySignature } from './webhook/webhook-signature.js';
import { jobId } from '../../common/utils/job-id.util.js';

type Tx = Prisma.TransactionClient;

export interface ProcessBillingEventJob {
  billingEventId: string;
  correlationId?: string;
}

export type ProcessOutcome = 'processed' | 'already-processed' | 'ignored';

const BILLING_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

const invalidSignature = () =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCode.WebhookSignatureInvalid, 'Webhook signature verification failed');

@Injectable()
export class BillingEventsService {
  private readonly logger = new Logger(BillingEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    @InjectQueue(QUEUES.BILLING_WEBHOOK) private readonly queue: Queue<ProcessBillingEventJob>,
    @Inject(billingConfig.KEY) private readonly config: ConfigType<typeof billingConfig>,
  ) {}

  async receive(rawBody: Buffer | undefined, signature: string | undefined): Promise<{ duplicate: boolean }> {
    const payload = rawBody?.toString('utf8') ?? '';
    if (!verifySignature(this.config.webhookSecret, payload, signature)) throw invalidSignature();

    let parsed: ReturnType<typeof parseProviderEvent> = null;
    try {
      parsed = parseProviderEvent(JSON.parse(payload));
    } catch {
      parsed = null;
    }
    if (!parsed) throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.ValidationFailed, 'Malformed webhook event');

    const inserted = await this.prisma.billingEvent.createMany({
      data: [{ externalEventId: parsed.id, type: parsed.type, payload: parsed.payload as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });

    if (inserted.count === 0) {
      const existing = await this.prisma.billingEvent.update({
        where: { externalEventId: parsed.id },
        data: { deliveryCount: { increment: 1 } },
        select: { id: true, status: true, deliveryCount: true },
      });
      this.logger.warn({
        event: 'billing.webhook_duplicate_delivery',
        externalEventId: parsed.id,
        type: parsed.type,
        deliveryCount: existing.deliveryCount,
        status: existing.status,
      });
      if (existing.status !== BillingEventStatus.PROCESSED) await this.enqueue(existing.id, existing.deliveryCount);
      return { duplicate: true };
    }

    const event = await this.prisma.billingEvent.findUniqueOrThrow({ where: { externalEventId: parsed.id }, select: { id: true } });
    await this.enqueue(event.id, 1);
    this.logger.log({ event: 'billing.webhook_received', externalEventId: parsed.id, type: parsed.type });
    return { duplicate: false };
  }

  async process(billingEventId: string, correlationId?: string): Promise<ProcessOutcome> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM billing_events WHERE id = ${billingEventId}::uuid FOR UPDATE`;
        const event = await tx.billingEvent.findUniqueOrThrow({ where: { id: billingEventId } });
        if (event.status === BillingEventStatus.PROCESSED) {
          this.logger.log({ event: 'billing.event_already_processed', externalEventId: event.externalEventId, correlationId });
          return 'already-processed';
        }

        const data = (event.payload as { data?: { object?: unknown } }).data?.object;
        let outcome: ProcessOutcome = 'processed';
        if (event.type === PROVIDER_EVENT_TYPES.CHECKOUT_COMPLETED) {
          await this.applyCheckoutCompleted(tx, event.id, data as CheckoutCompletedObject, correlationId);
        } else if (event.type === PROVIDER_EVENT_TYPES.SUBSCRIPTION_DELETED) {
          await this.applySubscriptionDeleted(tx, data as SubscriptionDeletedObject, correlationId);
        } else {
          outcome = 'ignored';
        }

        await tx.billingEvent.update({
          where: { id: event.id },
          data: { status: BillingEventStatus.PROCESSED, processedAt: new Date(), attempts: { increment: 1 }, lastError: null },
        });
        return outcome;
      });
    } catch (error) {
      await this.prisma.billingEvent.update({
        where: { id: billingEventId },
        data: { status: BillingEventStatus.FAILED, attempts: { increment: 1 }, lastError: String(error).slice(0, 2000) },
      });
      throw error;
    }
  }

  private async applyCheckoutCompleted(
    tx: Tx,
    billingEventId: string,
    object: CheckoutCompletedObject,
    correlationId?: string,
  ): Promise<void> {
    const session = await tx.checkoutSession.findUnique({ where: { externalId: object.id } });
    if (!session) throw new Error(`Unknown checkout session ${object.id}`);
    const claimed = await tx.checkoutSession.updateMany({
      where: { id: session.id, status: { not: CheckoutSessionStatus.COMPLETED } },
      data: { status: CheckoutSessionStatus.COMPLETED, completedAt: new Date() },
    });
    if (claimed.count === 0) {
      this.logger.warn({
        event: 'billing.checkout_already_completed',
        workspaceId: session.workspaceId,
        sessionId: object.id,
        paymentId: object.payment_intent,
        correlationId,
      });
      return;
    }
    const subscription = await tx.subscription.findUniqueOrThrow({ where: { workspaceId: session.workspaceId } });

    const payment = await tx.payment.createMany({
      data: [
        {
          workspaceId: session.workspaceId,
          subscriptionId: subscription.id,
          billingEventId,
          externalPaymentId: object.payment_intent,
          plan: session.plan,
          amountCents: session.amountCents,
          currency: session.currency,
          status: PaymentStatus.SUCCEEDED,
          paidAt: new Date(),
        },
      ],
      skipDuplicates: true,
    });
    if (payment.count === 0) {
      this.logger.warn({ event: 'billing.payment_already_recorded', paymentId: object.payment_intent, correlationId });
      return;
    }

    const now = new Date();
    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        plan: session.plan,
        status: SubscriptionStatus.ACTIVE,
        externalCustomerId: object.customer,
        externalSubscriptionId: object.subscription,
        currentPeriodStart: now,
        currentPeriodEnd: new Date(now.getTime() + BILLING_PERIOD_MS),
        cancelAtPeriodEnd: false,
      },
    });
    this.logger.log({
      event: 'billing.plan_changed',
      workspaceId: session.workspaceId,
      from: subscription.plan,
      to: session.plan,
      reason: 'checkout_completed',
      correlationId,
    });
  }

  private async applySubscriptionDeleted(tx: Tx, object: SubscriptionDeletedObject, correlationId?: string): Promise<void> {
    const subscription = await tx.subscription.findUnique({ where: { workspaceId: object.metadata.workspaceId } });
    if (!subscription || subscription.plan === PlanCode.FREE) return;
    if (subscription.externalSubscriptionId !== object.id) {
      this.logger.warn({
        event: 'billing.stale_subscription_event_ignored',
        workspaceId: subscription.workspaceId,
        eventSubscriptionId: object.id,
        currentSubscriptionId: subscription.externalSubscriptionId,
        correlationId,
      });
      return;
    }
    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        plan: PlanCode.FREE,
        status: SubscriptionStatus.ACTIVE,
        externalSubscriptionId: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
      },
    });
    this.logger.log({
      event: 'billing.plan_changed',
      workspaceId: subscription.workspaceId,
      from: subscription.plan,
      to: PlanCode.FREE,
      reason: 'subscription_deleted',
      correlationId,
    });
  }

  private async enqueue(billingEventId: string, delivery: number): Promise<void> {
    await this.queue.add(
      JOBS.PROCESS_BILLING_EVENT,
      { billingEventId, correlationId: this.cls.isActive() ? this.cls.getId() : undefined },
      { jobId: jobId('billing-event', billingEventId, delivery) },
    );
  }
}
