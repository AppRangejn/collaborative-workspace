import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import { frontendConfig } from '../../config/index.js';
import { AppException, ErrorCode, ForbiddenAppException, NotFoundAppException } from '../../common/exceptions/index.js';
import { generateOpaqueToken, sha256Hex } from '../../common/utils/crypto.util.js';
import { normalizeEmail } from '../../common/utils/normalize.util.js';
import { INVITATION_TTL_MS, JOBS, QUEUES } from '../../constants/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import { WorkspaceRole } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { PlanLimitsService } from '../billing/plan-limits/plan-limits.service.js';
import { CollabBusService } from '../collab-gateway/bus/collab-bus.service.js';
import type { WorkspaceInvitationJob } from '../notifications/jobs/notification-jobs.js';
import { WorkspaceAccessService } from './access/workspace-access.service.js';
import { canInviteWithRole } from './access/workspace-roles.js';
import { CreateInvitationDto, InvitationDto } from './dto/invitation.dto.js';
import { WorkspaceDto } from './dto/workspace.dto.js';
import { WorkspacesService } from './workspaces.service.js';
import { jobId } from '../../common/utils/job-id.util.js';

const invitationInclude = {
  workspace: { select: { id: true, name: true } },
  invitedBy: { select: { name: true } },
} satisfies Prisma.WorkspaceInvitationInclude;

type InvitationWithRelations = Prisma.WorkspaceInvitationGetPayload<{ include: typeof invitationInclude }>;

const toInvitationDto = (i: InvitationWithRelations): InvitationDto => ({
  id: i.id,
  email: i.email,
  role: i.role,
  workspace: { id: i.workspace.id, name: i.workspace.name },
  invitedByName: i.invitedBy?.name ?? null,
  expiresAt: i.expiresAt.toISOString(),
  createdAt: i.createdAt.toISOString(),
});

const invalidInvitation = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCode.InvitationInvalid, 'Invitation is invalid, expired or not addressed to you');

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WorkspaceAccessService,
    private readonly planLimits: PlanLimitsService,
    private readonly workspaces: WorkspacesService,
    private readonly collabBus: CollabBusService,
    private readonly cls: ClsService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifications: Queue,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
  ) {}

  async create(actorId: string, workspaceId: string, dto: CreateInvitationDto): Promise<InvitationDto> {
    const actorRole = await this.access.requireRole(actorId, workspaceId, WorkspaceRole.ADMIN);
    if (!canInviteWithRole(actorRole, dto.role)) {
      throw new ForbiddenAppException('Your role cannot invite members with this role');
    }
    const email = normalizeEmail(dto.email);

    const existingMember = await this.prisma.workspaceMember.findFirst({
      where: { workspaceId, user: { email } },
      select: { userId: true },
    });
    if (existingMember) {
      throw new AppException(HttpStatus.CONFLICT, ErrorCode.Conflict, 'This user is already a member of the workspace');
    }

    const token = generateOpaqueToken();
    const invitation = await this.prisma.$transaction(async (tx) => {
      await tx.workspaceInvitation.updateMany({
        where: { workspaceId, email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.planLimits.assertCanAddMember(tx, workspaceId, { countPending: true });
      return tx.workspaceInvitation.create({
        data: {
          workspaceId,
          email,
          role: dto.role,
          tokenHash: sha256Hex(token),
          invitedById: actorId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        include: invitationInclude,
      });
    });

    const job: WorkspaceInvitationJob = {
      invitationId: invitation.id,
      email,
      workspaceId,
      workspaceName: invitation.workspace.name,
      inviterId: actorId,
      acceptUrl: `${this.frontend.url}/invite/${token}`,
      correlationId: this.cls.getId(),
    };
    await this.notifications.add(JOBS.NOTIFY_WORKSPACE_INVITATION, job, { jobId: jobId('invitation', invitation.id) });
    this.logger.log({ event: 'workspace.invitation_created', workspaceId, invitationId: invitation.id, role: dto.role });
    return toInvitationDto(invitation);
  }

  async listForWorkspace(actorId: string, workspaceId: string): Promise<InvitationDto[]> {
    await this.access.requireRole(actorId, workspaceId, WorkspaceRole.ADMIN);
    const invitations = await this.prisma.workspaceInvitation.findMany({
      where: { workspaceId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      include: invitationInclude,
      orderBy: { createdAt: 'desc' },
    });
    return invitations.map(toInvitationDto);
  }

  async revoke(actorId: string, workspaceId: string, invitationId: string): Promise<void> {
    await this.access.requireRole(actorId, workspaceId, WorkspaceRole.ADMIN);
    const { count } = await this.prisma.workspaceInvitation.updateMany({
      where: { id: invitationId, workspaceId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundAppException('Invitation');
  }

  async listForUser(email: string): Promise<InvitationDto[]> {
    const invitations = await this.prisma.workspaceInvitation.findMany({
      where: { email: normalizeEmail(email), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      include: invitationInclude,
      orderBy: { createdAt: 'desc' },
    });
    return invitations.map(toInvitationDto);
  }

  async acceptById(user: { id: string; email: string }, invitationId: string): Promise<WorkspaceDto> {
    const invitation = await this.prisma.workspaceInvitation.findUnique({ where: { id: invitationId } });
    return this.accept(user, invitation);
  }

  async acceptByToken(user: { id: string; email: string }, token: string): Promise<WorkspaceDto> {
    const invitation = await this.prisma.workspaceInvitation.findUnique({ where: { tokenHash: sha256Hex(token) } });
    return this.accept(user, invitation);
  }

  async decline(user: { id: string; email: string }, invitationId: string): Promise<void> {
    const { count } = await this.prisma.workspaceInvitation.updateMany({
      where: { id: invitationId, email: normalizeEmail(user.email), acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw invalidInvitation();
  }

  private async accept(
    user: { id: string; email: string },
    invitation: { id: string; workspaceId: string; email: string; role: WorkspaceRole; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null } | null,
  ): Promise<WorkspaceDto> {
    if (
      !invitation ||
      invitation.email !== normalizeEmail(user.email) ||
      invitation.revokedAt ||
      invitation.expiresAt.getTime() <= Date.now()
    ) {
      throw invalidInvitation();
    }

    if (!invitation.acceptedAt) {
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const { count } = await tx.workspaceInvitation.updateMany({
          where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { acceptedAt: now },
        });
        const already = await tx.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId: user.id } },
        });
        if (count === 0) {
          if (already) return;
          throw invalidInvitation();
        }
        if (!already) {
          await this.planLimits.assertCanAddMember(tx, invitation.workspaceId, { countPending: false });
          await tx.workspaceMember.create({
            data: { workspaceId: invitation.workspaceId, userId: user.id, role: invitation.role },
          });
        }
      });
      await this.collabBus.publish({ type: 'access-changed', workspaceId: invitation.workspaceId, userIds: [user.id] });
      this.logger.log({ event: 'workspace.invitation_accepted', workspaceId: invitation.workspaceId, userId: user.id });
    }
    return this.workspaces.get(user.id, invitation.workspaceId);
  }
}
