import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import * as Y from 'yjs';
import { collabConfig } from '../../../config/index.js';
import { COLLAB_TX_MAX_WAIT_MS, COLLAB_TX_TIMEOUT_MS } from '../../../constants/index.js';
import { sha256Hex } from '../../../common/utils/crypto.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import type { DocumentContent } from '../../documents/content/block.types.js';
import { docFromState, extractDocumentContent } from '../../documents/content/ydoc-content.js';

type Tx = Prisma.TransactionClient;

export interface LoadedDocument {
  doc: Y.Doc;
  pendingUpdates: number;
}

export interface PersistedChange {
  documentId: string;
  workspaceId: string;
  contentVersion: number;
  titleChanged: boolean;
  contentChanged: boolean;
  stored: boolean;
  publicationSlug: string | null;
}

function projectionHash(content: DocumentContent): string {
  return sha256Hex(JSON.stringify([content.text, content.blocks]));
}

const CRDT_TX_OPTIONS = { maxWait: COLLAB_TX_MAX_WAIT_MS, timeout: COLLAB_TX_TIMEOUT_MS };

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

  async persist(documentId: string, update: Uint8Array, editorId: string | null): Promise<PersistedChange> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const before = await tx.document.findUniqueOrThrow({
        where: { id: documentId },
        select: {
          workspaceId: true,
          title: true,
          contentHash: true,
          contentVersion: true,
          publication: { select: { slug: true } },
        },
      });
      const publicationSlug = before.publication?.slug ?? null;
      const { count } = await tx.documentUpdate.createMany({
        data: [{ documentId, update: Buffer.from(update), updateHash: sha256Hex(update) }],
        skipDuplicates: true,
      });
      if (count === 0) {
        return {
          documentId,
          workspaceId: before.workspaceId,
          contentVersion: before.contentVersion,
          titleChanged: false,
          contentChanged: false,
          stored: false,
          publicationSlug,
        };
      }

      const { doc, updates } = await this.loadInTransaction(tx, documentId);
      try {
        const content = this.safeExtract(documentId, doc);
        const contentHash = content ? projectionHash(content) : null;
        const contentChanged =
          content !== null && (contentHash !== before.contentHash || content.title !== before.title);
        let contentVersion = before.contentVersion;
        if (contentChanged) {
          const updated = await tx.document.update({
            where: { id: documentId },
            data: {
              title: content.title,
              contentText: content.text,
              contentBlocks: content.blocks as unknown as Prisma.InputJsonValue,
              contentHash,
              contentVersion: { increment: 1 },
              ...(editorId && { lastEditedById: editorId }),
            },
            select: { contentVersion: true },
          });
          contentVersion = updated.contentVersion;
        } else if (content === null && editorId) {
          await tx.document.update({ where: { id: documentId }, data: { lastEditedById: editorId }, select: { id: true } });
        }
        if (updates.length >= this.config.compactionThreshold) await this.compactInTransaction(tx, documentId, doc, updates);
        return {
          documentId,
          workspaceId: before.workspaceId,
          contentVersion,
          titleChanged: contentChanged && before.title !== content.title,
          contentChanged,
          stored: true,
          publicationSlug,
        };
      } finally {
        doc.destroy();
      }
    }, CRDT_TX_OPTIONS);
  }

  async compact(documentId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId}::uuid FOR UPDATE`;
      const { doc, updates } = await this.loadInTransaction(tx, documentId);
      try {
        await this.compactInTransaction(tx, documentId, doc, updates);
      } finally {
        doc.destroy();
      }
    }, CRDT_TX_OPTIONS);
  }

  private async loadInTransaction(tx: Tx, documentId: string): Promise<{ doc: Y.Doc; updates: { id: bigint }[] }> {
    const [state, updates] = await Promise.all([
      tx.documentState.findUnique({ where: { documentId }, select: { state: true } }),
      tx.documentUpdate.findMany({ where: { documentId }, orderBy: { id: 'asc' }, select: { id: true, update: true } }),
    ]);
    const doc = docFromState(state?.state ?? new Uint8Array(), updates.map((u) => u.update));
    return { doc, updates };
  }

  private async compactInTransaction(tx: Tx, documentId: string, doc: Y.Doc, updates: { id: bigint }[]): Promise<void> {
    const last = updates.at(-1);
    if (!last) return;
    const merged = Buffer.from(Y.encodeStateAsUpdate(doc));
    await tx.documentState.upsert({
      where: { documentId },
      create: { documentId, state: merged, compactedThroughUpdateId: last.id },
      update: { state: merged, compactedThroughUpdateId: last.id },
    });
    await tx.documentUpdate.deleteMany({ where: { documentId, id: { lte: last.id } } });
    this.logger.log({ event: 'collab.compacted', documentId, mergedUpdates: updates.length, bytes: merged.length });
  }

  private safeExtract(documentId: string, doc: Y.Doc): DocumentContent | null {
    try {
      return extractDocumentContent(doc);
    } catch (error) {
      this.logger.error({ event: 'collab.projection_failed', documentId, error: String(error) });
      return null;
    }
  }
}
