import { Injectable } from '@nestjs/common';
import { NotFoundAppException } from '../../common/exceptions/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ListNotificationsQueryDto, NotificationDto, UnreadCountDto } from './dto/notification.dto.js';

function withCurrentTitle(payload: Record<string, unknown>, title: string | undefined): Record<string, unknown> {
  if (!('documentTitle' in payload) || title === undefined) return payload;
  return { ...payload, documentTitle: title || 'Untitled' };
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, query: ListNotificationsQueryDto): Promise<NotificationDto[]> {
    const notifications = await this.prisma.notification.findMany({
      where: {
        userId,
        ...(query.unreadOnly && { readAt: null }),
        ...(query.before && { createdAt: { lt: new Date(query.before) } }),
      },
      include: { actor: { select: { id: true, name: true } }, document: { select: { title: true } } },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 30,
    });
    return notifications.map((n) => ({
      id: n.id,
      type: n.type,
      workspaceId: n.workspaceId,
      documentId: n.documentId,
      actor: n.actor,
      payload: withCurrentTitle((n.payload ?? {}) as Record<string, unknown>, n.document?.title),
      readAt: n.readAt?.toISOString() ?? null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  async unreadCount(userId: string): Promise<UnreadCountDto> {
    return { count: await this.prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    const { count } = await this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { readAt: new Date() },
    });
    if (count === 0) throw new NotFoundAppException('Notification');
  }

  async markAllRead(userId: string): Promise<void> {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
  }
}
