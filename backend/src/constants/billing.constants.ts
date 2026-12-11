export const PLANS = {
  FREE: 'FREE',
  PRO: 'PRO',
  TEAM: 'TEAM',
} as const;

export type PlanCode = (typeof PLANS)[keyof typeof PLANS];

export interface PlanLimits {
  readonly maxMembers: number;
  readonly maxDocuments: number;
  readonly maxStorageBytes: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const PLAN_LIMITS: Readonly<Record<PlanCode, PlanLimits>> = {
  FREE: { maxMembers: 3, maxDocuments: 50, maxStorageBytes: 100 * MB },
  PRO: { maxMembers: 10, maxDocuments: 1_000, maxStorageBytes: 5 * GB },
  TEAM: { maxMembers: 100, maxDocuments: 10_000, maxStorageBytes: 50 * GB },
};
