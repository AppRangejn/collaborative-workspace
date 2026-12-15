import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import sanitizeHtml from 'sanitize-html';
import { AppException, ErrorCode, ForbiddenAppException, NotFoundAppException } from '../../common/exceptions/index.js';
import { CONTENT_LIMITS, JOBS, QUEUES } from '../../constants/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { DocumentAccessService } from '../documents/access/document-access.service.js';
import { sanitizeText } from '../documents/content/sanitize.js';
import type { CommentReplyJob, MentionJob } from '../notifications/jobs/notification-jobs.js';
import { CommentDto, CreateCommentDto, CreateThreadDto, ThreadDto, UpdateCommentDto } from './dto/comment.dto.js';
import { sha256Hex } from '../../common/utils/crypto.util.js';
import { jobId } from '../../common/utils/job-id.util.js';

const commentInclude = {
  author: { select: { id: true, name: true } },
  mentions: { include: { user: { select: { id: true, name: true } } } },
} satisfies Prisma.CommentInclude;

const threadInclude = {
  resolvedBy: { select: { id: true, name: true } },
  comments: { include: commentInclude, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.CommentThreadInclude;

type CommentRow = Prisma.CommentGetPayload<{ include: typeof commentInclude }>;
type ThreadRow = Prisma.CommentThreadGetPayload<{ include: typeof threadInclude }>;

// sanitize-html returns HTML: it strips the tags but re-encodes `&`, `<`, `>` and `"` in the remaining text.
// Comments are stored and rendered as plain text (React escapes on output), so these entities must be decoded
// once, otherwise "Tom & Jerry" would be shown as "Tom &amp; Jerry". `&amp;` is decoded last on purpose,
// so a literal "&amp;lt;" in the output becomes "&lt;" and not "<".
const OUTPUT_ENTITIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/&lt;/g, '<'],
  [/&gt;/g, '>'],
  [/&quot;/g, '"'],
  [/&#39;/g, "'"],
  [/&amp;/g, '&'],
];

export function sanitizeCommentBody(body: string): string {
  const html = sanitizeHtml(body, { allowedTags: [], allowedAttributes: {}, disallowedTagsMode: 'discard' });
  const plain = OUTPUT_ENTITIES.reduce((text, [pattern, char]) => text.replace(pattern, char), html);
  return sanitizeText(plain, CONTENT_LIMITS.COMMENT_MAX).trim();
}

const toCommentDto = (c: CommentRow): CommentDto => ({
  id: c.id,
  threadId: c.threadId,
  author: c.author,
  body: c.deletedAt ? '' : c.body,
  mentions: c.deletedAt ? [] : c.mentions.map((m) => m.user),
  createdAt: c.createdAt.toISOString(),
  editedAt: c.editedAt?.toISOString() ?? null,
  deleted: c.deletedAt !== null,
});

const toThreadDto = (t: ThreadRow): ThreadDto => ({
  id: t.id,
  documentId: t.documentId,
  blockId: t.blockId,
  resolvedAt: t.resolvedAt?.toISOString() ?? null,
  resolvedBy: t.resolvedBy,
  comments: t.comments.map(toCommentDto),
  createdAt: t.createdAt.toISOString(),
});

@Injectable()
export class CommentsService {
  private readonly logger = new Logger(CommentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly cls: ClsService,
    @InjectQueue(QUEUES.NOTIFICATIONS) private readonly notifications: Queue<MentionJob | CommentReplyJob>,
  ) {}

  async listThreads(userId: string, documentId: string, shareToken?: string): Promise<ThreadDto[]> {
    await this.access.require({ userId, documentId, shareToken }, 'view');
    const threads = await this.prisma.commentThread.findMany({
      where: { documentId },
      include: threadInclude,
      orderBy: { createdAt: 'asc' },
    });
    return threads.map(toThreadDto);
  }

  async createThread(userId: string, documentId: string, dto: CreateThreadDto, shareToken?: string): Promise<ThreadDto> {
    const access = await this.access.require({ userId, documentId, shareToken }, 'comment');
    const body = this.cleanBody(dto.body);
    const mentioned = await this.allowedMentions(documentId, userId, dto.mentionedUserIds);

    const thread = await this.prisma.commentThread.create({
      data: {
        documentId,
        blockId: dto.blockId,
        createdById: userId,
        comments: {
          create: {
            authorId: userId,
            body,
            mentions: { create: mentioned.map((id) => ({ userId: id })) },
          },
        },
      },
      include: threadInclude,
    });
    const comment = thread.comments[0];
    if (comment) await this.notifyMentions(comment.id, documentId, access.workspaceId, userId, mentioned, body);
    return toThreadDto(thread);
  }

  async reply(userId: string, threadId: string, dto: CreateCommentDto, shareToken?: string): Promise<CommentDto> {
    const thread = await this.findThread(threadId);
    const access = await this.access.require({ userId, documentId: thread.documentId, shareToken }, 'comment');
    const body = this.cleanBody(dto.body);
    const mentioned = await this.allowedMentions(thread.documentId, userId, dto.mentionedUserIds);

    const comment = await this.prisma.comment.create({
      data: { threadId, authorId: userId, body, mentions: { create: mentioned.map((id) => ({ userId: id })) } },
      include: commentInclude,
    });
    await this.notifyMentions(comment.id, thread.documentId, access.workspaceId, userId, mentioned, body);
    const job: CommentReplyJob = {
      commentId: comment.id,
      threadId,
      documentId: thread.documentId,
      workspaceId: access.workspaceId,
      actorId: userId,
      excerpt: body.slice(0, 140),
      correlationId: this.cls.getId(),
    };
    await this.notifications.add(JOBS.NOTIFY_COMMENT_REPLY, job, { jobId: jobId('reply', comment.id) });
    return toCommentDto(comment);
  }

  async update(userId: string, commentId: string, dto: UpdateCommentDto, shareToken?: string): Promise<CommentDto> {
    const existing = await this.prisma.comment.findUnique({
      where: { id: commentId },
      include: { thread: { select: { documentId: true } }, mentions: { select: { userId: true } } },
    });
    if (!existing || existing.deletedAt) throw new NotFoundAppException('Comment');
    const access = await this.access.require({ userId, documentId: existing.thread.documentId, shareToken }, 'comment');
    if (existing.authorId !== userId) throw new ForbiddenAppException('Only the author can edit a comment');

    const body = this.cleanBody(dto.body);
    const mentioned = await this.allowedMentions(existing.thread.documentId, userId, dto.mentionedUserIds);
    const previous = new Set(existing.mentions.map((m) => m.userId));
    const added = mentioned.filter((id) => !previous.has(id));

    const comment = await this.prisma.$transaction(async (tx) => {
      await tx.commentMention.deleteMany({ where: { commentId, userId: { notIn: mentioned } } });
      await tx.commentMention.createMany({ data: added.map((id) => ({ commentId, userId: id })), skipDuplicates: true });
      return tx.comment.update({ where: { id: commentId }, data: { body, editedAt: new Date() }, include: commentInclude });
    });
    await this.notifyMentions(commentId, existing.thread.documentId, access.workspaceId, userId, added, body);
    return toCommentDto(comment);
  }

  async remove(userId: string, commentId: string, shareToken?: string): Promise<void> {
    const existing = await this.prisma.comment.findUnique({
      where: { id: commentId },
      include: { thread: { select: { documentId: true } } },
    });
    if (!existing || existing.deletedAt) throw new NotFoundAppException('Comment');
    const access = await this.access.require({ userId, documentId: existing.thread.documentId, shareToken }, 'comment');
    if (existing.authorId !== userId && !access.permissions.canManage) throw new ForbiddenAppException();
    await this.prisma.comment.update({ where: { id: commentId }, data: { deletedAt: new Date() } });
  }

  async setResolved(userId: string, threadId: string, resolved: boolean, shareToken?: string): Promise<ThreadDto> {
    const thread = await this.findThread(threadId);
    await this.access.require({ userId, documentId: thread.documentId, shareToken }, 'comment');
    const updated = await this.prisma.commentThread.update({
      where: { id: threadId },
      data: resolved ? { resolvedAt: new Date(), resolvedById: userId } : { resolvedAt: null, resolvedById: null },
      include: threadInclude,
    });
    return toThreadDto(updated);
  }

  private cleanBody(raw: string): string {
    const body = sanitizeCommentBody(raw);
    if (body.length === 0) throw new AppException(HttpStatus.BAD_REQUEST, ErrorCode.ValidationFailed, 'Comment cannot be empty');
    return body;
  }

  private async findThread(threadId: string): Promise<{ id: string; documentId: string }> {
    const thread = await this.prisma.commentThread.findUnique({ where: { id: threadId }, select: { id: true, documentId: true } });
    if (!thread) throw new NotFoundAppException('Thread');
    return thread;
  }

  private async allowedMentions(documentId: string, authorId: string, userIds: string[] | undefined): Promise<string[]> {
    const candidates = [...new Set(userIds ?? [])].filter((id) => id !== authorId);
    const viewers = await this.access.viewersAmong(documentId, candidates);
    return candidates.filter((id) => viewers.has(id));
  }

  private async notifyMentions(
    commentId: string,
    documentId: string,
    workspaceId: string,
    actorId: string,
    userIds: string[],
    body: string,
  ): Promise<void> {
    if (userIds.length === 0) return;
    const job: MentionJob = {
      commentId,
      documentId,
      workspaceId,
      actorId,
      userIds,
      excerpt: body.slice(0, 140),
      correlationId: this.cls.getId(),
    };
    await this.notifications.add(JOBS.NOTIFY_MENTION, job, { jobId: jobId('mention', commentId, sha256Hex(userIds.sort().join(','))) });
    this.logger.log({ event: 'comment.mentions', commentId, documentId, mentioned: userIds.length });
  }
}
