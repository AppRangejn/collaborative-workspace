import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException, ErrorCode, NotFoundAppException, PlanLimitExceededException } from '../../../common/exceptions/index.js';
import { PLAN_LIMITS, PlanLimits } from '../../../constants/index.js';
import { PlanCode, Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';

export interface WorkspaceUsage {
  plan: PlanCode;
  limits: PlanLimits;
  members: number;
  pendingInvitations: number;
  documents: number;
  storageBytes: number;
}

type Tx = Prisma.TransactionClient;

@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  async lockPlan(tx: Tx, workspaceId: string): Promise<PlanCode> {
    const rows = await tx.$queryRaw<{ plan: PlanCode }[]>`
      SELECT plan FROM subscriptions WHERE workspace_id = ${workspaceId}::uuid FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new NotFoundAppException('Workspace');
    return row.plan;
  }

  async assertCanAddMember(tx: Tx, workspaceId: string, options: { countPending: boolean }): Promise<void> {
    const plan = await this.lockPlan(tx, workspaceId);
    const { maxMembers } = PLAN_LIMITS[plan];
    const members = await tx.workspaceMember.count({ where: { workspaceId } });
    const pending = options.countPending ? await this.countPendingInvitations(tx, workspaceId) : 0;
    if (members + pending >= maxMembers) {
      throw new PlanLimitExceededException('members', plan, maxMembers, members + pending);
    }
  }

  async assertCanCreateDocument(tx: Tx, workspaceId: string, count = 1): Promise<void> {
    const plan = await this.lockPlan(tx, workspaceId);
    const { maxDocuments } = PLAN_LIMITS[plan];
    const documents = await tx.document.count({ where: { workspaceId, deletedAt: null } });
    if (documents + count > maxDocuments) {
      throw new PlanLimitExceededException('documents', plan, maxDocuments, documents);
    }
  }

  async assertCanStore(tx: Tx, workspaceId: string, extraBytes: number): Promise<void> {
    const plan = await this.lockPlan(tx, workspaceId);
    const { maxStorageBytes } = PLAN_LIMITS[plan];
    const workspace = await tx.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { storageUsedBytes: true },
    });
    const used = Number(workspace.storageUsedBytes);
    if (used + extraBytes > maxStorageBytes) {
      throw new PlanLimitExceededException('storage', plan, maxStorageBytes, used);
    }
  }

  async assertUsageFits(workspaceId: string, plan: PlanCode): Promise<void> {
    const usage = await this.getUsage(workspaceId);
    const limits = PLAN_LIMITS[plan];
    const mb = (bytes: number) => `${Math.ceil(bytes / (1024 * 1024))} MB`;
    const exceeded = [
      usage.members > limits.maxMembers && { resource: 'members', used: `${usage.members} members`, allowed: `${limits.maxMembers} members` },
      usage.documents > limits.maxDocuments && { resource: 'documents', used: `${usage.documents} pages`, allowed: `${limits.maxDocuments} pages` },
      usage.storageBytes > limits.maxStorageBytes && { resource: 'storage', used: mb(usage.storageBytes), allowed: mb(limits.maxStorageBytes) },
    ].filter((item): item is { resource: string; used: string; allowed: string } => Boolean(item));
    if (exceeded.length === 0) return;
    throw new AppException(
      HttpStatus.CONFLICT,
      ErrorCode.PlanDowngradeBlocked,
      `The workspace uses ${exceeded.map((e) => e.used).join(', ')}, but the ${plan} plan allows ${exceeded.map((e) => e.allowed).join(', ')}. Reduce usage before switching plans.`,
      { plan, exceeded: exceeded.map((e) => e.resource) },
    );
  }

  async getUsage(workspaceId: string): Promise<WorkspaceUsage> {
    const [subscription, members, pendingInvitations, documents, workspace] = await Promise.all([
      this.prisma.subscription.findUnique({ where: { workspaceId }, select: { plan: true } }),
      this.prisma.workspaceMember.count({ where: { workspaceId } }),
      this.countPendingInvitations(this.prisma, workspaceId),
      this.prisma.document.count({ where: { workspaceId, deletedAt: null } }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { storageUsedBytes: true } }),
    ]);
    if (!subscription || !workspace) throw new NotFoundAppException('Workspace');
    return {
      plan: subscription.plan,
      limits: PLAN_LIMITS[subscription.plan],
      members,
      pendingInvitations,
      documents,
      storageBytes: Number(workspace.storageUsedBytes),
    };
  }

  private countPendingInvitations(tx: Tx, workspaceId: string): Promise<number> {
    return tx.workspaceInvitation.count({
      where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    });
  }
}
