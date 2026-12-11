import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { appConfig, billingConfig } from '../../../config/index.js';
import { randomId } from '../../../common/utils/crypto.util.js';
import { API_DEFAULT_VERSION, API_PREFIX, REDIS_CLIENT } from '../../../constants/index.js';
import { PlanCode } from '../../../generated/prisma/enums.js';
import { PROVIDER_EVENT_TYPES, ProviderEvent } from '../webhook/provider-events.js';
import { SIGNATURE_HEADER, signPayload } from '../webhook/webhook-signature.js';

const EVENT_TTL_SECONDS = 7 * 24 * 60 * 60;
const DELIVERY_TIMEOUT_MS = 5_000;
const eventKey = (id: string) => `mock-provider:event:${id}`;

export interface Delivery {
  eventId: string;
  delivered: boolean;
  status: number;
}

@Injectable()
export class MockPaymentProvider {
  private readonly logger = new Logger(MockPaymentProvider.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(appConfig.KEY) private readonly app: ConfigType<typeof appConfig>,
    @Inject(billingConfig.KEY) private readonly billing: ConfigType<typeof billingConfig>,
  ) {}

  newCheckoutSessionId(): string {
    return randomId('cs');
  }

  async completeCheckout(session: {
    externalId: string;
    workspaceId: string;
    plan: PlanCode;
    amountCents: number;
    currency: string;
    customerId: string | null;
  }): Promise<Delivery> {
    const event: ProviderEvent = {
      id: randomId('evt'),
      type: PROVIDER_EVENT_TYPES.CHECKOUT_COMPLETED,
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: session.externalId,
          payment_intent: randomId('pi'),
          customer: session.customerId ?? randomId('cus'),
          subscription: randomId('sub'),
          amount_total: session.amountCents,
          currency: session.currency.toLowerCase(),
          metadata: { workspaceId: session.workspaceId, plan: session.plan },
        },
      },
    };
    return this.emit(event);
  }

  async cancelSubscription(subscription: { workspaceId: string; externalSubscriptionId: string | null; customerId: string | null }): Promise<Delivery> {
    const event: ProviderEvent = {
      id: randomId('evt'),
      type: PROVIDER_EVENT_TYPES.SUBSCRIPTION_DELETED,
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: subscription.externalSubscriptionId ?? randomId('sub'),
          customer: subscription.customerId ?? randomId('cus'),
          metadata: { workspaceId: subscription.workspaceId },
        },
      },
    };
    return this.emit(event);
  }

  async storedEvent(eventId: string): Promise<ProviderEvent | null> {
    const raw = await this.redis.get(eventKey(eventId));
    return raw ? (JSON.parse(raw) as ProviderEvent) : null;
  }

  async redeliver(eventId: string): Promise<Delivery | null> {
    const event = await this.storedEvent(eventId);
    if (!event) return null;
    this.logger.log({ event: 'mock_provider.redelivery', eventId });
    return this.deliver(event);
  }

  private async emit(event: ProviderEvent): Promise<Delivery> {
    await this.redis.set(eventKey(event.id), JSON.stringify(event), 'EX', EVENT_TTL_SECONDS);
    return this.deliver(event);
  }

  private async deliver(event: ProviderEvent): Promise<Delivery> {
    const payload = JSON.stringify(event);
    const url = `http://127.0.0.1:${this.app.apiPort}/${API_PREFIX}/v${API_DEFAULT_VERSION}/billing/webhook`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signPayload(this.billing.webhookSecret, payload) },
        body: payload,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      this.logger.log({ event: 'mock_provider.delivered', eventId: event.id, type: event.type, status: response.status });
      return { eventId: event.id, delivered: response.ok, status: response.status };
    } catch (error) {
      this.logger.error({ event: 'mock_provider.delivery_failed', eventId: event.id, error: String(error) });
      return { eventId: event.id, delivered: false, status: 0 };
    }
  }
}
