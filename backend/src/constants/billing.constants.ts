import { PlanCode } from '../generated/prisma/enums.js';

export { PlanCode };

export interface PlanLimits {
  readonly maxMembers: number;
  readonly maxDocuments: number;
  readonly maxStorageBytes: number;
}

export interface PlanPrice {
  /** Monthly price used by the mock checkout. */
  readonly amountCents: number;
  readonly currency: string;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Keyed by the database enum, so a new plan cannot be added without limits. */
export const PLAN_LIMITS: Readonly<Record<PlanCode, PlanLimits>> = {
  FREE: { maxMembers: 3, maxDocuments: 50, maxStorageBytes: 100 * MB },
  PRO: { maxMembers: 10, maxDocuments: 1_000, maxStorageBytes: 5 * GB },
  TEAM: { maxMembers: 100, maxDocuments: 10_000, maxStorageBytes: 50 * GB },
};

export const PLAN_PRICES: Readonly<Record<PlanCode, PlanPrice>> = {
  FREE: { amountCents: 0, currency: 'USD' },
  PRO: { amountCents: 1_000, currency: 'USD' },
  TEAM: { amountCents: 2_500, currency: 'USD' },
};

export const CHECKOUT_SESSION_TTL_MS = 30 * 60 * 1000;
