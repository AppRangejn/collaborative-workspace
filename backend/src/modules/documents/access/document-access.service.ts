import { Injectable } from '@nestjs/common';
import { ForbiddenAppException, NotFoundAppException } from '../../../common/exceptions/index.js';
import { sha256Hex } from '../../../common/utils/crypto.util.js';
import { DocumentAccessLevel, WorkspaceRole } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import {
  DocumentCapability,
  DocumentPermissions,
  hasCapability,
  resolveDocumentPermissions,
} from './permissions.js';

export interface ResolvedDocumentAccess {
  documentId: string;
  workspaceId: string;
  deleted: boolean;
  workspaceRole: WorkspaceRole | null;
  permissions: DocumentPermissions;
  linkExpiresAt: Date | null;
}

export interface AccessRequest {
  userId: string;
  documentId: string;
  shareToken?: string;
}

@Injectable()
export class DocumentAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(request: AccessRequest, options: { includeDeleted?: boolean } = {}): Promise<ResolvedDocumentAccess | null> {
    const document = await this.prisma.document.findUnique({
      where: { id: request.documentId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });
    if (!document) return null;

    const [membership, share, link] = await Promise.all([
      this.prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: document.workspaceId, userId: request.userId } },
        select: { role: true },
      }),
      this.prisma.documentShare.findUnique({
        where: { documentId_userId: { documentId: document.id, userId: request.userId } },
        select: { level: true },
      }),
      this.resolveLink(document.id, request.shareToken),
    ]);

    const deleted = document.deletedAt !== null;
    const workspaceRole = membership?.role ?? null;
    const permissions = resolveDocumentPermissions({
      workspaceRole,
      shareLevel: share?.level ?? null,
      linkLevel: link?.level ?? null,
      deleted: deleted && !options.includeDeleted,
    });

    return {
      documentId: document.id,
      workspaceId: document.workspaceId,
      deleted,
      workspaceRole,
      permissions,
      linkExpiresAt: link?.expiresAt ?? null,
    };
  }

  async viewersAmong(documentId: string, userIds: string[]): Promise<Set<string>> {
    const permissions = await this.permissionsAmong(documentId, userIds);
    return new Set([...permissions].filter(([, granted]) => granted.canView).map(([userId]) => userId));
  }

  async permissionsAmong(documentId: string, userIds: string[]): Promise<Map<string, DocumentPermissions>> {
    const candidates = [...new Set(userIds)];
    if (candidates.length === 0) return new Map();
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { workspaceId: true, deletedAt: true },
    });
    if (!document || document.deletedAt) return new Map();

    const [members, shares] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId: document.workspaceId, userId: { in: candidates } },
        select: { userId: true, role: true },
      }),
      this.prisma.documentShare.findMany({
        where: { documentId, userId: { in: candidates } },
        select: { userId: true, level: true },
      }),
    ]);
    const roles = new Map(members.map((member) => [member.userId, member.role]));
    const levels = new Map(shares.map((share) => [share.userId, share.level]));
    return new Map(
      candidates.map((userId) => [
        userId,
        resolveDocumentPermissions({
          workspaceRole: roles.get(userId) ?? null,
          shareLevel: levels.get(userId) ?? null,
          linkLevel: null,
          deleted: false,
        }),
      ]),
    );
  }

  async require(
    request: AccessRequest,
    capability: DocumentCapability,
    options: { includeDeleted?: boolean } = {},
  ): Promise<ResolvedDocumentAccess> {
    const access = await this.resolve(request, options);
    if (!access || !access.permissions.canView) throw new NotFoundAppException('Document');
    if (!hasCapability(access.permissions, capability)) throw new ForbiddenAppException();
    return access;
  }

  private async resolveLink(
    documentId: string,
    token: string | undefined,
  ): Promise<{ level: DocumentAccessLevel; expiresAt: Date | null } | null> {
    if (!token) return null;
    const link = await this.prisma.documentShareLink.findUnique({
      where: { tokenHash: sha256Hex(token) },
      select: { documentId: true, level: true, revokedAt: true, expiresAt: true },
    });
    if (!link || link.documentId !== documentId || link.revokedAt) return null;
    if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) return null;
    return { level: link.level, expiresAt: link.expiresAt };
  }
}
