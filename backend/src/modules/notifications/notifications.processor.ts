import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { JOBS, QUEUES, QUEUE_WORKER_OPTIONS } from '../../constants/index.js';
import { NotificationType, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { DocumentAccessService } from '../documents/access/document-access.service.js';
import type { CommentReplyJob, DocumentSharedJob, MentionJob, WorkspaceInvitationJob } from './jobs/notification-jobs.js';
import { MockMailerService } from './mock-mailer.service.js';

@Processor(QUEUES.NOTIFICATIONS, QUEUE_WORKER_OPTIONS)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MockMailerService,
    private readonly access: DocumentAccessService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case JOBS.NOTIFY_WORKSPACE_INVITATION:
        return this.invitation(job.data as WorkspaceInvitationJob);
      case JOBS.NOTIFY_MENTION:
        return this.mention(job.data as MentionJob);
      case JOBS.NOTIFY_COMMENT_REPLY:
        return this.reply(job.data as CommentReplyJob);
      case JOBS.NOTIFY_DOCUMENT_SHARED:
        return this.shared(job.data as DocumentSharedJob);
      default:
        this.logger.warn({ event: 'notifications.unknown_job', name: job.name });
    }
  }

  private async invitation(data: WorkspaceInvitationJob): Promise<void> {
    const inviter = await this.prisma.user.findUnique({ where: { id: data.inviterId }, select: { name: true } });
    await this.mailer.send({
      to: data.email,
      subject: `${inviter?.name ?? 'Someone'} invited you to ${data.workspaceName}`,
      link: data.acceptUrl,
      correlationId: data.correlationId,
    });
    const recipient = await this.prisma.user.findUnique({ where: { email: data.email }, select: { id: true } });
    if (!recipient) return;
    await this.create([
      {
        userId: recipient.id,
        type: NotificationType.WORKSPACE_INVITATION,
        workspaceId: data.workspaceId,
        actorId: data.inviterId,
        payload: { invitationId: data.invitationId, workspaceName: data.workspaceName },
        dedupeKey: `invitation:${data.invitationId}`,
      },
    ], data.correlationId);
  }

  private async mention(data: MentionJob): Promise<void> {
    const [title, recipients] = await Promise.all([
      this.documentTitle(data.documentId),
      this.withAccess(data.documentId, data.userIds),
    ]);
    await this.create(
      recipients.map((userId) => ({
        userId,
        type: NotificationType.MENTION,
        workspaceId: data.workspaceId,
        documentId: data.documentId,
        actorId: data.actorId,
        payload: { commentId: data.commentId, documentTitle: title, excerpt: data.excerpt },
        dedupeKey: `mention:${data.commentId}:${userId}`,
      })),
      data.correlationId,
    );
  }

  private async reply(data: CommentReplyJob): Promise<void> {
    const [title, participants, mentioned] = await Promise.all([
      this.documentTitle(data.documentId),
      this.prisma.comment.findMany({
        where: { threadId: data.threadId, deletedAt: null, authorId: { not: null } },
        select: { authorId: true },
        distinct: ['authorId'],
      }),
      this.prisma.commentMention.findMany({ where: { commentId: data.commentId }, select: { userId: true } }),
    ]);
    const skip = new Set([data.actorId, ...mentioned.map((m) => m.userId)]);
    const candidates = participants.map((p) => p.authorId).filter((id): id is string => id !== null && !skip.has(id));
    const recipients = await this.withAccess(data.documentId, candidates);
    if (recipients.length < candidates.length) {
      this.logger.log({
        event: 'notifications.reply_recipients_without_access',
        commentId: data.commentId,
        skipped: candidates.length - recipients.length,
        correlationId: data.correlationId,
      });
    }
    await this.create(
      recipients.map((userId) => ({
        userId,
        type: NotificationType.COMMENT_REPLY,
        workspaceId: data.workspaceId,
        documentId: data.documentId,
        actorId: data.actorId,
        payload: { commentId: data.commentId, threadId: data.threadId, documentTitle: title, excerpt: data.excerpt },
        dedupeKey: `reply:${data.commentId}:${userId}`,
      })),
      data.correlationId,
    );
  }

  private async shared(data: DocumentSharedJob): Promise<void> {
    const [title, recipients] = await Promise.all([
      this.documentTitle(data.documentId),
      this.withAccess(data.documentId, [data.userId]),
    ]);
    // The share may have been removed (or the page deleted) before the job ran: nothing to announce then.
    if (recipients.length === 0) return;
    await this.create(
      [
        {
          userId: data.userId,
          type: NotificationType.DOCUMENT_SHARED,
          workspaceId: data.workspaceId,
          documentId: data.documentId,
          actorId: data.actorId,
          payload: { documentTitle: title, level: data.level },
          dedupeKey: `shared:${data.documentId}:${data.userId}:${data.sharedAt ?? data.level}`,
        },
      ],
      data.correlationId,
    );
  }

  private async create(rows: Prisma.NotificationCreateManyInput[], correlationId?: string): Promise<void> {
    if (rows.length === 0) return;
    const { count } = await this.prisma.notification.createMany({ data: rows, skipDuplicates: true });
    this.logger.log({
      event: 'notifications.created',
      type: rows[0]?.type,
      created: count,
      duplicatesSkipped: rows.length - count,
      correlationId,
    });
  }

  private async withAccess(documentId: string, userIds: string[]): Promise<string[]> {
    const viewers = await this.access.viewersAmong(documentId, userIds);
    return userIds.filter((userId) => viewers.has(userId));
  }

  private async documentTitle(documentId: string): Promise<string> {
    const document = await this.prisma.document.findUnique({ where: { id: documentId }, select: { title: true } });
    return document?.title || 'Untitled';
  }
}
