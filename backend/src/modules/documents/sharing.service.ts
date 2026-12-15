import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import { frontendConfig } from '../../config/index.js';
import { AppException, ErrorCode, NotFoundAppException } from '../../common/exceptions/index.js';
import { generateOpaqueToken, sha256Hex } from '../../common/utils/crypto.util.js';
import { normalizeEmail } from '../../common/utils/normalize.util.js';
import { JOBS, QUEUES } from '../../constants/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { publicUserSelect, toUserDto } from '../auth/dto/user.dto.js';
import { CollabBusService } from '../collab-gateway/bus/collab-bus.service.js';
import { ContentChangeNotifier } from '../collab-gateway/persistence/content-change.notifier.js';
import type { DocumentSharedJob } from '../notifications/jobs/notification-jobs.js';
import { DocumentAccessService } from './access/document-access.service.js';
import { MemberAccessDto, SetMemberAccessDto, UserRefDto } from './dto/document.dto.js';
import {
  CreateShareLinkDto,
  CreatedShareLinkDto,
  LinkLevel,
  ResolvedShareLinkDto,
  ShareDto,
  ShareLinkDto,
  UpsertShareDto,
} from './dto/sharing.dto.js';
import { jobId } from '../../common/utils/job-id.util.js';

const invalidLink = () =>
  new AppException(HttpStatus.NOT_FOUND, ErrorCode.ShareLinkInvalid, 'This link is invalid, revoked or expired');

@Injectable()
export class SharingService {
  private readonly logger = new Logger(SharingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly collabBus: CollabBusService,
    private readonly cls: ClsService,
    private readonly notifier: ContentChangeNotifier,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifications: Queue<DocumentSharedJob>,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
  ) {}

  async listShares(userId: string, documentId: string): Promise<ShareDto[]> {
    await this.access.require({ userId, documentId }, 'manage');
    const shares = await this.prisma.documentShare.findMany({
      where: { documentId },
      include: { user: { select: publicUserSelect } },
      orderBy: { createdAt: 'asc' },
    });
    return shares.map((s) => ({ user: toUserDto(s.user), level: s.level, createdAt: s.createdAt.toISOString() }));
  }

  async upsertShare(actorId: string, documentId: string, dto: UpsertShareDto): Promise<ShareDto> {
    const access = await this.access.require({ userId: actorId, documentId }, 'manage');
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(dto.email) }, select: publicUserSelect });
    if (!user) throw new NotFoundAppException('User with this email');
    if (user.id === actorId) {
      throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCode.Conflict, 'You cannot share a page with yourself');
    }

    const previous = await this.prisma.documentShare.findUnique({
      where: { documentId_userId: { documentId, userId: user.id } },
      select: { level: true },
    });
    const share = await this.prisma.documentShare.upsert({
      where: { documentId_userId: { documentId, userId: user.id } },
      create: { documentId, userId: user.id, level: dto.level, grantedById: actorId },
      update: { level: dto.level, grantedById: actorId },
    });
    // A share applies to the page and all its subpages: live sessions on any of them re-check this user.
    await this.collabBus.publish({ type: 'access-changed', documentIds: await this.access.subtreeIds(documentId), userIds: [user.id] });
    // Notify on a new share or a level change only. The grant time keys the job and the notification, so a repeated
    // delivery is deduplicated while sharing again later (after an unshare, or with another level) notifies again.
    if (previous?.level !== dto.level) {
      const sharedAt = share.updatedAt.getTime();
      await this.notifications.add(
        JOBS.NOTIFY_DOCUMENT_SHARED,
        {
          documentId,
          workspaceId: access.workspaceId,
          userId: user.id,
          actorId,
          level: dto.level,
          sharedAt,
          correlationId: this.cls.getId(),
        },
        { jobId: jobId('shared', documentId, user.id, sharedAt) },
      );
    }
    this.logger.log({ event: 'document.shared', documentId, userId: user.id, level: dto.level, actorId });
    return { user: toUserDto(user), level: share.level, createdAt: share.createdAt.toISOString() };
  }

  async removeShare(actorId: string, documentId: string, userId: string): Promise<void> {
    await this.access.require({ userId: actorId, documentId }, 'manage');
    const { count } = await this.prisma.documentShare.deleteMany({ where: { documentId, userId } });
    if (count === 0) throw new NotFoundAppException('Share');
    await this.collabBus.publish({ type: 'access-changed', documentIds: await this.access.subtreeIds(documentId), userIds: [userId] });
    this.logger.log({ event: 'document.unshared', documentId, userId, actorId });
  }

  /**
   * Restricts what workspace members get from their role on a page and all its subpages (null lifts it). Only OWNER
   * and ADMIN can do this, and they are never restricted themselves; people with a share keep their shared level.
   */
  async setMemberAccess(actorId: string, documentId: string, dto: SetMemberAccessDto): Promise<MemberAccessDto> {
    const access = await this.access.require({ userId: actorId, documentId }, 'restrict');
    await this.prisma.document.update({ where: { id: documentId }, data: { memberAccess: dto.memberAccess }, select: { id: true } });
    const subtree = await this.access.subtreeIds(documentId);
    await Promise.all([
      this.notifier.invalidateTree(access.workspaceId),
      this.collabBus.publish({ type: 'access-changed', documentIds: subtree }),
    ]);
    this.logger.log({ event: 'document.member_access_set', documentId, memberAccess: dto.memberAccess, actorId });
    const updated = await this.access.require({ userId: actorId, documentId }, 'view');
    return { memberAccess: updated.memberAccess, inheritedMemberAccess: updated.inheritedMemberAccess };
  }

  /**
   * People who can be @mentioned on a page: workspace members and shared users who can actually view it.
   * Only offered to callers whose own access does not come from a share link alone (a workspace membership or a
   * direct share): the list names the workspace's members, which anyone holding a link must not be able to read.
   */
  async mentionCandidates(userId: string, documentId: string, shareToken?: string): Promise<UserRefDto[]> {
    // Checked with the link first, so an inaccessible page still answers 404 like every other document route.
    const access = await this.access.require({ userId, documentId, shareToken }, 'view');
    if (shareToken) {
      const direct = await this.access.resolve({ userId, documentId });
      if (!direct?.permissions.canView) return [];
    }
    const [members, shared] = await Promise.all([
      this.prisma.workspaceMember.findMany({ where: { workspaceId: access.workspaceId }, select: { userId: true } }),
      this.prisma.documentShare.findMany({ where: { document: { workspaceId: access.workspaceId } }, select: { userId: true } }),
    ]);
    const candidates = [...new Set([...members, ...shared].map((row) => row.userId))].filter((id) => id !== userId);
    const viewers = await this.access.viewersAmong(documentId, candidates);
    if (viewers.size === 0) return [];
    return this.prisma.user.findMany({
      where: { id: { in: [...viewers] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async createLink(actorId: string, documentId: string, dto: CreateShareLinkDto): Promise<CreatedShareLinkDto> {
    await this.access.require({ userId: actorId, documentId }, 'manage');
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.ValidationFailed, 'expiresAt must be in the future');
    }
    const token = generateOpaqueToken();
    const link = await this.prisma.documentShareLink.create({
      data: { documentId, tokenHash: sha256Hex(token), level: dto.level, expiresAt, createdById: actorId },
    });
    this.logger.log({ event: 'document.share_link_created', documentId, linkId: link.id, level: dto.level, actorId });
    return Object.assign(this.toLinkDto(link), { token, url: `${this.frontend.url}/s/${token}` });
  }

  async listLinks(actorId: string, documentId: string): Promise<ShareLinkDto[]> {
    await this.access.require({ userId: actorId, documentId }, 'manage');
    const links = await this.prisma.documentShareLink.findMany({
      where: { documentId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
    });
    return links.map((link) => this.toLinkDto(link));
  }

  async revokeLink(actorId: string, documentId: string, linkId: string): Promise<void> {
    await this.access.require({ userId: actorId, documentId }, 'manage');
    const { count } = await this.prisma.documentShareLink.updateMany({
      where: { id: linkId, documentId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) throw new NotFoundAppException('Share link');
    await this.collabBus.publish({ type: 'access-changed', documentIds: await this.access.subtreeIds(documentId) });
  }

  async resolveLink(token: string): Promise<ResolvedShareLinkDto> {
    const link = await this.prisma.documentShareLink.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: { document: { select: { workspaceId: true, deletedAt: true } } },
    });
    if (!link || link.revokedAt || link.document.deletedAt) throw invalidLink();
    if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) throw invalidLink();
    return { documentId: link.documentId, workspaceId: link.document.workspaceId, level: link.level as LinkLevel };
  }

  private toLinkDto(link: { id: string; level: string; expiresAt: Date | null; createdAt: Date }): ShareLinkDto {
    return {
      id: link.id,
      level: link.level as LinkLevel,
      expiresAt: link.expiresAt?.toISOString() ?? null,
      createdAt: link.createdAt.toISOString(),
    };
  }
}
