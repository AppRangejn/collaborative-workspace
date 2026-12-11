import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import * as Y from 'yjs';
import { collabConfig } from '../../../config/index.js';
import { sha256Hex } from '../../../common/utils/crypto.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import type { DocumentContent } from '../../documents/content/block.types.js';
import { docFromState, extractDocumentContent } from '../../documents/content/ydoc-content.js';

export interface LoadedDocument {
  doc: Y.Doc;
  pendingUpdates: number;
}

export interface PersistedChange {
  documentId: string;
  workspaceId: string;
  contentVersion: number;
  titleChanged: boolean;
  stored: boolean;
}

@Injectable()
export class CrdtStoreService {
  private readonly logger = new Logger(CrdtStoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(collabConfig.KEY) private readonly config: ConfigType<typeof collabConfig>,
  ) {}

  async load(documentId: string): Promise<LoadedDocument> {
    const [state, updates] = await this.prisma.$transaction(
      [
        this.prisma.documentState.findUnique({ where: { documentId }, select: { state: true } }),
        this.prisma.documentUpdate.findMany({
          where: { documentId },
          orderBy: { id: 'asc' },
          select: { update: true },
        }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const doc = docFromState(
      state?.state ?? new Uint8Array(),
      updates.map((u) => u.update),
    );
    return { doc, pendingUpdates: updates.length };
  }

  async persist(
    documentId: string,
    update: Uint8Array,
    content: DocumentContent,
    editorId: string | null,
  ): Promise<PersistedChange> {
    const change = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.documentUpdate.createMany({
        data: [{ documentId, update: Buffer.from(update), updateHash: sha256Hex(update) }],
        skipDuplicates: true,
      });
      const before = await tx.document.findUniqueOrThrow({ where: { id: documentId }, select: { title: true } });
      if (count === 0 && before.title === content.title) {
        const current = await tx.document.findUniqueOrThrow({
          where: { id: documentId },
          select: { workspaceId: true, contentVersion: true },
        });
        return { documentId, workspaceId: current.workspaceId, contentVersion: current.contentVersion, titleChanged: false, stored: false };
      }
      const updated = await tx.document.update({
        where: { id: documentId },
        data: {
          title: content.title,
          contentText: content.text,
          contentBlocks: content.blocks as unknown as Prisma.InputJsonValue,
          contentVersion: { increment: 1 },
          ...(editorId && { lastEditedById: editorId }),
        },
        select: { workspaceId: true, contentVersion: true },
      });
      return {
        documentId,
        workspaceId: updated.workspaceId,
        contentVersion: updated.contentVersion,
        titleChanged: before.title !== content.title,
        stored: count > 0,
      };
    });

    if (change.stored) await this.compactIfNeeded(documentId);
    return change;
  }

  async refreshProjection(documentId: string, content: DocumentContent): Promise<PersistedChange | null> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.document.findUniqueOrThrow({
        where: { id: documentId },
        select: { title: true, contentText: true, contentBlocks: true },
      });
      const unchanged =
        current.title === content.title &&
        current.contentText === content.text &&
        JSON.stringify(current.contentBlocks) === JSON.stringify(content.blocks);
      if (unchanged) return null;
      const updated = await tx.document.update({
        where: { id: documentId },
        data: {
          title: content.title,
          contentText: content.text,
          contentBlocks: content.blocks as unknown as Prisma.InputJsonValue,
          contentVersion: { increment: 1 },
        },
        select: { workspaceId: true, contentVersion: true },
      });
      return {
        documentId,
        workspaceId: updated.workspaceId,
        contentVersion: updated.contentVersion,
        titleChanged: current.title !== content.title,
        stored: false,
      };
    });
  }

  async compactIfNeeded(documentId: string): Promise<boolean> {
    const pending = await this.prisma.documentUpdate.count({ where: { documentId } });
    if (pending < this.config.compactionThreshold) return false;
    await this.compact(documentId);
    return true;
  }

  async compact(documentId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const [state, updates] = await Promise.all([
        tx.documentState.findUnique({ where: { documentId }, select: { state: true } }),
        tx.documentUpdate.findMany({ where: { documentId }, orderBy: { id: 'asc' }, select: { id: true, update: true } }),
      ]);
      const last = updates.at(-1);
      if (!last) return;

      const doc = docFromState(state?.state ?? new Uint8Array(), updates.map((u) => u.update));
      const merged = Buffer.from(Y.encodeStateAsUpdate(doc));
      doc.destroy();

      await tx.documentState.upsert({
        where: { documentId },
        create: { documentId, state: merged, compactedThroughUpdateId: last.id },
        update: { state: merged, compactedThroughUpdateId: last.id },
      });
      await tx.documentUpdate.deleteMany({ where: { documentId, id: { lte: last.id } } });
      this.logger.log({ event: 'collab.compacted', documentId, mergedUpdates: updates.length, bytes: merged.length });
    });
  }

  extract(doc: Y.Doc): DocumentContent {
    return extractDocumentContent(doc);
  }
}
