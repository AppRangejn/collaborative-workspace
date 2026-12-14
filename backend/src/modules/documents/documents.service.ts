import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import * as Y from 'yjs';
import { frontendConfig } from '../../config/index.js';
import { AppException, ErrorCode, NotFoundAppException } from '../../common/exceptions/index.js';
import { CACHE_KEYS, CACHE_TTL_SECONDS, REDIS_CACHE, YDOC_FIELDS } from '../../constants/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import { WorkspaceRole } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { readThroughVersionedCache } from '../../infrastructure/redis/versioned-cache.js';
import { PlanLimitsService } from '../billing/plan-limits/plan-limits.service.js';
import { CollabBusService } from '../collab-gateway/bus/collab-bus.service.js';
import { ContentChangeNotifier } from '../collab-gateway/persistence/content-change.notifier.js';
import { WorkspaceAccessService } from '../workspaces/access/workspace-access.service.js';
import { DocumentAccessService, ResolvedDocumentAccess } from './access/document-access.service.js';
import {
  CreateDocumentDto,
  DocumentDto,
  MoveDocumentDto,
  SharedDocumentDto,
  TreeNodeDto,
  UpdateDocumentDto,
} from './dto/document.dto.js';

type Tx = Prisma.TransactionClient;

const MIN_POSITION_GAP = 1e-9;

export const documentMetadataSelect = {
  id: true,
  workspaceId: true,
  parentId: true,
  title: true,
  icon: true,
  contentVersion: true,
  createdAt: true,
  updatedAt: true,
  deletedAt: true,
  publication: { select: { slug: true, publishedAt: true } },
  lastEditedBy: { select: { id: true, name: true } },
} satisfies Prisma.DocumentSelect;

type DocumentWithRelations = Prisma.DocumentGetPayload<{ select: typeof documentMetadataSelect }>;

export function positionBetween(previous: number | null, next: number | null): number | null {
  if (previous === null && next === null) return 1;
  if (previous === null) return (next as number) - 1;
  if (next === null) return previous + 1;
  if (next - previous < MIN_POSITION_GAP) return null;
  return (previous + next) / 2;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly workspaceAccess: WorkspaceAccessService,
    private readonly planLimits: PlanLimitsService,
    private readonly notifier: ContentChangeNotifier,
    private readonly collabBus: CollabBusService,
    @Inject(REDIS_CACHE) private readonly redis: Redis,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
  ) {}

  async tree(userId: string, workspaceId: string): Promise<TreeNodeDto[]> {
    await this.workspaceAccess.requireMember(userId, workspaceId);
    return readThroughVersionedCache(
      this.redis,
      {
        versionKey: CACHE_KEYS.treeVersion(workspaceId),
        prefix: CACHE_KEYS.treePrefix(workspaceId),
        ttlSeconds: CACHE_TTL_SECONDS.DOCUMENT_TREE,
      },
      () => this.loadTree(workspaceId),
    );
  }

  private async loadTree(workspaceId: string): Promise<TreeNodeDto[]> {
    const documents = await this.prisma.document.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ parentId: 'asc' }, { position: 'asc' }],
      select: {
        id: true,
        parentId: true,
        title: true,
        icon: true,
        position: true,
        updatedAt: true,
        publication: { select: { slug: true } },
      },
    });
    return documents.map((d) => ({
      id: d.id,
      parentId: d.parentId,
      title: d.title,
      icon: d.icon,
      position: d.position,
      isPublished: d.publication !== null,
      updatedAt: d.updatedAt.toISOString(),
    }));
  }

  async sharedWithMe(userId: string): Promise<SharedDocumentDto[]> {
    const shares = await this.prisma.documentShare.findMany({
      where: { userId, document: { deletedAt: null } },
      select: {
        level: true,
        document: {
          select: {
            id: true,
            workspaceId: true,
            title: true,
            icon: true,
            position: true,
            updatedAt: true,
            publication: { select: { slug: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const memberOf = new Set(
      (await this.prisma.workspaceMember.findMany({ where: { userId }, select: { workspaceId: true } })).map(
        (m) => m.workspaceId,
      ),
    );
    return shares
      .filter((s) => !memberOf.has(s.document.workspaceId))
      .map((s) => ({
        id: s.document.id,
        workspaceId: s.document.workspaceId,
        parentId: null,
        title: s.document.title,
        icon: s.document.icon,
        position: s.document.position,
        isPublished: s.document.publication !== null,
        updatedAt: s.document.updatedAt.toISOString(),
        level: s.level,
      }));
  }

  async trash(userId: string, workspaceId: string): Promise<TreeNodeDto[]> {
    await this.workspaceAccess.requireRole(userId, workspaceId, WorkspaceRole.EDITOR);
    const documents = await this.prisma.document.findMany({
      where: { workspaceId, deletedAt: { not: null } },
      orderBy: { deletedAt: 'desc' },
      take: 200,
      select: { id: true, parentId: true, title: true, icon: true, position: true, updatedAt: true },
    });
    return documents.map((d) => ({
      id: d.id,
      parentId: d.parentId,
      title: d.title,
      icon: d.icon,
      position: d.position,
      isPublished: false,
      updatedAt: d.updatedAt.toISOString(),
    }));
  }

  async create(userId: string, workspaceId: string, dto: CreateDocumentDto): Promise<DocumentDto> {
    await this.workspaceAccess.requireRole(userId, workspaceId, WorkspaceRole.EDITOR);
    const title = dto.title ?? '';
    const initial = new Y.Doc();
    if (title) initial.getText(YDOC_FIELDS.TITLE).insert(0, title);
    const state = Buffer.from(Y.encodeStateAsUpdate(initial));
    initial.destroy();

    const created = await this.prisma.$transaction(async (tx) => {
      await this.planLimits.assertCanCreateDocument(tx, workspaceId);
      await this.lockTree(tx, workspaceId);
      const parentId = dto.parentId ?? null;
      if (parentId) await this.requireActiveParent(tx, workspaceId, parentId);
      const last = await tx.document.findFirst({
        where: { workspaceId, parentId, deletedAt: null },
        orderBy: { position: 'desc' },
        select: { position: true },
      });
      return tx.document.create({
        data: {
          workspaceId,
          parentId,
          title,
          position: (last?.position ?? 0) + 1,
          createdById: userId,
          lastEditedById: userId,
          state: { create: { state } },
        },
        select: documentMetadataSelect,
      });
    });

    await this.notifier.contentChanged(created.id, workspaceId, { treeChanged: true, publicationSlug: null });
    this.logger.log({ event: 'document.created', documentId: created.id, workspaceId, userId });
    return this.toDto(created, await this.access.require({ userId, documentId: created.id }, 'view'));
  }

  async get(userId: string, documentId: string, shareToken?: string): Promise<DocumentDto> {
    const access = await this.access.require({ userId, documentId, shareToken }, 'view');
    const document = await this.prisma.document.findUniqueOrThrow({ where: { id: documentId }, select: documentMetadataSelect });
    return this.toDto(document, access);
  }

  async update(userId: string, documentId: string, dto: UpdateDocumentDto, shareToken?: string): Promise<DocumentDto> {
    const access = await this.access.require({ userId, documentId, shareToken }, 'edit');
    const document = await this.prisma.document.update({
      where: { id: documentId },
      data: { ...(dto.icon !== undefined && { icon: dto.icon }), lastEditedById: userId },
      select: documentMetadataSelect,
    });
    await this.notifier.invalidateTree(access.workspaceId);
    return this.toDto(document, access);
  }

  async move(userId: string, documentId: string, dto: MoveDocumentDto): Promise<TreeNodeDto[]> {
    const access = await this.access.require({ userId, documentId }, 'manage');
    const { workspaceId } = access;
    if (dto.parentId === documentId || dto.afterId === documentId) throw this.invalidMove('A page cannot be placed relative to itself');

    await this.prisma.$transaction(async (tx) => {
      await this.lockTree(tx, workspaceId);
      if (dto.parentId) {
        await this.requireActiveParent(tx, workspaceId, dto.parentId);
        const descendants = await this.subtreeIds(tx, documentId);
        if (descendants.includes(dto.parentId)) throw this.invalidMove('A page cannot be moved into its own subpage');
      }

      const siblings = await tx.document.findMany({
        where: { workspaceId, parentId: dto.parentId, deletedAt: null, id: { not: documentId } },
        orderBy: { position: 'asc' },
        select: { id: true, position: true },
      });
      let index = 0;
      if (dto.afterId) {
        const afterIndex = siblings.findIndex((s) => s.id === dto.afterId);
        if (afterIndex === -1) throw this.invalidMove('afterId must be a sibling under the target parent');
        index = afterIndex + 1;
      }

      let position = positionBetween(siblings[index - 1]?.position ?? null, siblings[index]?.position ?? null);
      if (position === null) {
        await Promise.all(
          siblings.map((s, i) => tx.document.update({ where: { id: s.id }, data: { position: i + 1 } })),
        );
        position = positionBetween(index > 0 ? index : null, index < siblings.length ? index + 1 : null) as number;
      }
      await tx.document.update({ where: { id: documentId }, data: { parentId: dto.parentId, position } });
    });

    await this.notifier.invalidateTree(workspaceId);
    this.logger.log({ event: 'document.moved', documentId, parentId: dto.parentId, userId });
    return this.tree(userId, workspaceId);
  }

  async remove(userId: string, documentId: string): Promise<void> {
    const access = await this.access.require({ userId, documentId }, 'manage');
    const ids = await this.prisma.$transaction(async (tx) => {
      await this.lockTree(tx, access.workspaceId);
      const subtree = await this.subtreeIds(tx, documentId);
      await tx.document.updateMany({ where: { id: { in: subtree }, deletedAt: null }, data: { deletedAt: new Date() } });
      return subtree;
    });

    await this.collabBus.publish({ type: 'documents-deleted', documentIds: ids });
    const publications = await this.prisma.documentPublication.findMany({
      where: { documentId: { in: ids } },
      select: { documentId: true, slug: true },
    });
    await Promise.all([
      this.notifier.invalidateTree(access.workspaceId),
      ...ids.map((id) => this.notifier.enqueueIndex(id)),
      ...publications.map((p) => this.notifier.enqueueRevalidation(p.documentId, p.slug, { immediate: true })),
    ]);
    this.logger.log({ event: 'document.deleted', documentId, cascaded: ids.length, userId });
  }

  async restore(userId: string, documentId: string): Promise<DocumentDto> {
    const access = await this.access.require({ userId, documentId }, 'manage', { includeDeleted: true });
    if (!access.deleted) return this.get(userId, documentId);

    const ids = await this.prisma.$transaction(async (tx) => {
      await this.planLimits.lockPlan(tx, access.workspaceId);
      await this.lockTree(tx, access.workspaceId);
      const document = await tx.document.findUniqueOrThrow({
        where: { id: documentId },
        select: { parentId: true, deletedAt: true },
      });
      if (!document.deletedAt) return [];
      const parentActive = document.parentId
        ? await tx.document.count({ where: { id: document.parentId, deletedAt: null } })
        : 1;
      const subtree = await this.subtreeIds(tx, documentId);
      const batch = await tx.document.findMany({
        where: { id: { in: subtree }, deletedAt: document.deletedAt },
        select: { id: true },
      });
      const restoring = batch.map((d) => d.id);
      await this.planLimits.assertCanCreateDocument(tx, access.workspaceId, restoring.length);
      await tx.document.updateMany({ where: { id: { in: restoring } }, data: { deletedAt: null } });
      if (!parentActive) await tx.document.update({ where: { id: documentId }, data: { parentId: null } });
      return restoring;
    });

    const publications = await this.prisma.documentPublication.findMany({
      where: { documentId: { in: ids } },
      select: { documentId: true, slug: true },
    });
    await Promise.all([
      this.notifier.invalidateTree(access.workspaceId),
      ...ids.map((id) => this.notifier.enqueueIndex(id)),
      ...publications.map((p) => this.notifier.enqueueRevalidation(p.documentId, p.slug, { immediate: true })),
    ]);
    this.logger.log({ event: 'document.restored', documentId, userId });
    return this.get(userId, documentId);
  }

  toDto(document: DocumentWithRelations, access: ResolvedDocumentAccess): DocumentDto {
    return {
      id: document.id,
      workspaceId: document.workspaceId,
      parentId: document.parentId,
      title: document.title,
      icon: document.icon,
      contentVersion: document.contentVersion,
      permissions: access.permissions,
      publication: document.publication
        ? {
            slug: document.publication.slug,
            url: `${this.frontend.url}/p/${document.publication.slug}`,
            publishedAt: document.publication.publishedAt.toISOString(),
          }
        : null,
      lastEditedBy: document.lastEditedBy,
      createdAt: document.createdAt.toISOString(),
      updatedAt: document.updatedAt.toISOString(),
      deletedAt: document.deletedAt?.toISOString() ?? null,
    };
  }

  private async lockTree(tx: Tx, workspaceId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${workspaceId}, 0))`;
  }

  private async requireActiveParent(tx: Tx, workspaceId: string, parentId: string): Promise<void> {
    const parent = await tx.document.findFirst({ where: { id: parentId, workspaceId, deletedAt: null }, select: { id: true } });
    if (!parent) throw new NotFoundAppException('Parent document');
  }

  private async subtreeIds(tx: Tx, rootId: string): Promise<string[]> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE subtree AS (
        SELECT id FROM documents WHERE id = ${rootId}::uuid
        UNION ALL
        SELECT d.id FROM documents d JOIN subtree s ON d.parent_id = s.id
      )
      SELECT id FROM subtree`;
    return rows.map((r) => r.id);
  }

  private invalidMove(message: string): AppException {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, ErrorCode.InvalidDocumentMove, message);
  }
}
