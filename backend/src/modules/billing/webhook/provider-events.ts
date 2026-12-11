import { PlanCode } from '../../../generated/prisma/enums.js';

export const PROVIDER_EVENT_TYPES = {
  CHECKOUT_COMPLETED: 'checkout.session.completed',
  SUBSCRIPTION_DELETED: 'customer.subscription.deleted',
} as const;

export interface CheckoutCompletedObject {
  id: string;
  payment_intent: string;
  customer: string;
  subscription: string;
  amount_total: number;
  currency: string;
  metadata: { workspaceId: string; plan: PlanCode };
}

export interface SubscriptionDeletedObject {
  id: string;
  customer: string;
  metadata: { workspaceId: string };
}

export type ProviderEvent =
  | { id: string; type: typeof PROVIDER_EVENT_TYPES.CHECKOUT_COMPLETED; created: number; data: { object: CheckoutCompletedObject } }
  | { id: string; type: typeof PROVIDER_EVENT_TYPES.SUBSCRIPTION_DELETED; created: number; data: { object: SubscriptionDeletedObject } };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseProviderEvent(raw: unknown): { id: string; type: string; payload: Record<string, unknown> } | null {
  if (!isRecord(raw)) return null;
  const { id, type, data } = raw;
  if (typeof id !== 'string' || !/^evt_[A-Za-z0-9]{8,64}$/.test(id)) return null;
  if (typeof type !== 'string' || type.length > 100 || !isRecord(data) || !isRecord(data.object)) return null;
  return { id, type, payload: raw };
}
