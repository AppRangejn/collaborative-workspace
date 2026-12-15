import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ForbiddenAppException, NotFoundAppException } from '../../common/exceptions/index.js';
import { JOBS, QUEUES } from '../../constants/index.js';
import { PlanCode, WorkspaceRole } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { publicUserSelect, toUserDto } from '../auth/dto/user.dto.js';
import { CollabBusService } from '../collab-gateway/bus/collab-bus.service.js';
import { ContentChangeNotifier } from '../collab-gateway/persistence/content-change.notifier.js';
import { WorkspaceAccessService } from './access/workspace-access.service.js';
import { canAssignRole } from './access/workspace-roles.js';
import { MemberDto, UpdateMemberRoleDto } from './dto/member.dto.js';
import { CreateWorkspaceDto, UpdateWorkspaceDto, WorkspaceDto } from './dto/workspace.dto.js';

@Injectable()
export class WorkspacesService {
  private readonly logger = new Logger(WorkspacesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WorkspaceAccessService,
    private readonly collabBus: CollabBusService,
    private readonly notifier: ContentChangeNotifier,
    @InjectQueue(QUEUES.STORAGE_CLEANUP) private readonly storageCleanupQueue: Queue,
  ) {}

  async create(userId: string, dto: CreateWorkspaceDto): Promise<WorkspaceDto> {
    const workspace = await this.prisma.workspace.create({
      data: {
        name: dto.name,
        members: { create: { userId, role: WorkspaceRole.OWNER } },
        subscription: { create: { plan: PlanCode.FREE } },
      },
    });
    this.logger.log({ event: 'workspace.created', workspaceId: workspace.id, userId });
    return {
      id: workspace.id,
      name: workspace.name,
      role: WorkspaceRole.OWNER,
      plan: PlanCode.FREE,
      createdAt: workspace.createdAt.toISOString(),
    };
  }

  async listForUser(userId: string): Promise<WorkspaceDto[]> {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: { include: { subscription: { select: { plan: true } } } } },
      orderBy: { joinedAt: 'asc' },
    });
    return memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      role: m.role,
      plan: m.workspace.subscription?.plan ?? PlanCode.FREE,
      createdAt: m.workspace.createdAt.toISOString(),
    }));
  }

  async get(userId: string, workspaceId: string): Promise<WorkspaceDto> {
    const role = await this.access.requireMember(userId, workspaceId);
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      include: { subscription: { select: { plan: true } } },
    });
    return {
      id: workspace.id,
      name: workspace.name,
      role,
      plan: workspace.subscription?.plan ?? PlanCode.FREE,
      createdAt: workspace.createdAt.toISOString(),
    };
  }

  async update(userId: string, workspaceId: string, dto: UpdateWorkspaceDto): Promise<WorkspaceDto> {
    await this.access.requireRole(userId, workspaceId, WorkspaceRole.ADMIN);
    await this.prisma.workspace.update({ where: { id: workspaceId }, data: { name: dto.name } });
    return this.get(userId, workspaceId);
  }

  async remove(userId: string, workspaceId: string): Promise<void> {
    await this.access.requireRole(userId, workspaceId, WorkspaceRole.OWNER);
    const documents = await this.prisma.document.findMany({
      where: { workspaceId },
      select: { id: true, publication: { select: { slug: true } } },
    });
    const documentIds = documents.map((d) => d.id);
    // Before the rows go away: every gateway flushes pending edits of open pages (still valid foreign keys) and
    // closes their sockets, so no session keeps accepting edits for a page that is about to disappear.
    await this.collabBus.publish({ type: 'documents-deleted', documentIds });
    await this.prisma.workspace.delete({ where: { id: workspaceId } });
    // Again after the delete, for a client that reconnected in between; its session now fails to load or is closed.
    await this.collabBus.publish({ type: 'documents-deleted', documentIds });
    const published = documents.flatMap((d) => (d.publication ? [{ documentId: d.id, slug: d.publication.slug }] : []));
    await Promise.all(published.map((p) => this.notifier.enqueueRevalidation(p.documentId, p.slug, { immediate: true })));
    // Listing and deleting every object of a large workspace can take minutes: the worker does it, with retries.
    await this.storageCleanupQueue.add(
      JOBS.CLEANUP_WORKSPACE_STORAGE,
      { workspaceId },
      { jobId: `workspace-storage-${workspaceId}` },
    );
    this.logger.log({ event: 'workspace.deleted', workspaceId, userId, unpublished: published.length });
  }

  async listMembers(userId: string, workspaceId: string): Promise<MemberDto[]> {
    await this.access.requireMember(userId, workspaceId);
    const members = await this.prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: publicUserSelect } },
      orderBy: { joinedAt: 'asc' },
    });
    return members.map((m) => ({ user: toUserDto(m.user), role: m.role, joinedAt: m.joinedAt.toISOString() }));
  }

  async updateMemberRole(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberRoleDto,
  ): Promise<MemberDto> {
    const actorRole = await this.access.requireRole(actorId, workspaceId, WorkspaceRole.ADMIN);
    const target = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: memberId } },
    });
    if (!target) throw new NotFoundAppException('Member');
    if (!canAssignRole(actorRole, target.role, dto.role)) {
      throw new ForbiddenAppException('Your role cannot assign this role to this member');
    }
    const updated = await this.prisma.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId, userId: memberId } },
      data: { role: dto.role },
      include: { user: { select: publicUserSelect } },
    });
    await this.collabBus.publish({ type: 'access-changed', workspaceId, userIds: [memberId] });
    this.logger.log({ event: 'workspace.member_role_changed', workspaceId, memberId, role: dto.role, actorId });
    return { user: toUserDto(updated.user), role: updated.role, joinedAt: updated.joinedAt.toISOString() };
  }

  async removeMember(actorId: string, workspaceId: string, memberId: string): Promise<void> {
    const actorRole = await this.access.requireMember(actorId, workspaceId);
    const target = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: memberId } },
    });
    if (!target) throw new NotFoundAppException('Member');
    if (target.role === WorkspaceRole.OWNER) throw new ForbiddenAppException('The owner cannot be removed');

    const leavingSelf = actorId === memberId;
    if (!leavingSelf && !canAssignRole(actorRole, target.role, WorkspaceRole.VIEWER)) {
      throw new ForbiddenAppException('Your role cannot remove this member');
    }
    await this.prisma.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
    await this.collabBus.publish({ type: 'access-changed', workspaceId, userIds: [memberId] });
    this.logger.log({ event: 'workspace.member_removed', workspaceId, memberId, actorId });
  }
}
