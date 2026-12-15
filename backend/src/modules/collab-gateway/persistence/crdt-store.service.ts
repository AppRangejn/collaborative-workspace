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

export interface AppendedUpdate {
  documentId: string;
  /** false when the very same update (same bytes) was already in the log: a redelivery, nothing new was stored. */
  stored: boolean;
}

export interface ProjectionResult {
  documentId: string;
  workspaceId: string;
  contentVersion: number;
  contentChanged: boolean;
  titleChanged: boolean;
  publicationSlug: string | null;
  /** Incremental updates still in the log; the caller schedules compaction when this passes the threshold. */
  pendingUpdates: number;
}

function projectionHash(content: DocumentContent): string {
  return sha256Hex(JSON.stringify([content.text, content.blocks]));
}

const CRDT_TX_OPTIONS = { maxWait: COLLAB_TX_MAX_WAIT_MS, timeout: COLLAB_TX_TIMEOUT_MS };

/**
 * Persistence of the Yjs document: an append-only log of updates (`document_updates`) on top of a compacted
 * state (`document_states`).
 *
 * Locking model:
 * - `append` is the only thing on the editing write path. It is one INSERT with no row lock and no read of the
 *   document state, so concurrent flushes from several gateway instances never wait for each other.
 * - `project` (title/text/blocks for search, the tree and public pages) and `compact` run in background jobs. Both
 *   take the same per-document transaction-scoped advisory lock, so they never interleave: a projection never reads
 *   a state that a compaction is halfway through replacing, and two projections finish in start order.
 * - Because appends take no lock, update ids are not committed in id order (id 100 may commit after id 101). The
 *   log is therefore never treated as "complete up to id N": compaction deletes exactly the rows it merged, and a
 *   late row simply stays in the log and is applied on the next load (Yjs updates are idempotent and commutative).
 *
 * Projection guarantee: enqueueing the projection job is a separate step after the append, so it can be lost (queue
 * error, process killed in between, redelivered bytes reported as `stored: false`). Each row therefore carries
 * `projected_at`, stamped by `project` for the rows it applied. `unprojectedDocuments` lets a periodic sweeper
 * re-enqueue documents with old unstamped rows, and `compact` only deletes stamped rows, so an unprojected edit
 * can never disappear into the compacted state without being projected.
 */
@Injectable()
export class CrdtStoreService {
  private readonly logger = new Logger(CrdtStoreService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(collabConfig.KEY) private readonly config: ConfigType<typeof collabConfig>,
  ) {}

  get compactionThreshold(): number {
    return this.config.compactionThreshold;
  }

  async load(documentId: string): Promise<LoadedDocument> {
    // One REPEATABLE READ snapshot for both reads: a compaction committing in between cannot make us read the old
    // state together with an already shortened log.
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

  /**
   * The flush write path: append one (merged) update to the log. Idempotent per update bytes thanks to the unique
   * (document_id, update_hash) index, so a redelivered update is not stored twice.
   */
  async append(documentId: string, update: Uint8Array, editorId: string | null): Promise<AppendedUpdate> {
    const { count } = await this.prisma.documentUpdate.createMany({
      data: [{ documentId, update: Buffer.from(update), updateHash: sha256Hex(update), editorId }],
      skipDuplicates: true,
    });
    return { documentId, stored: count > 0 };
  }

  /**
   * Recomputes the stored projection from the persisted log. Runs in a debounced background job, never on the
   * editing path. Returns null when the document no longer exists.
   */
  async project(documentId: string): Promise<ProjectionResult | null> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockDocument(tx, documentId);
      const before = await tx.document.findUnique({
        where: { id: documentId },
        select: {
          workspaceId: true,
          title: true,
          contentHash: true,
          contentVersion: true,
          publication: { select: { slug: true } },
        },
      });
      if (!before) return null;

      const { doc, updates } = await this.loadInTransaction(tx, documentId);
      try {
        const content = this.safeExtract(documentId, doc);
        const contentHash = content ? projectionHash(content) : null;
        const contentChanged = content !== null && (contentHash !== before.contentHash || content.title !== before.title);
        let contentVersion = before.contentVersion;
        if (contentChanged) {
          // The author of the newest logged update that carries one; after a compaction the log may be empty, and
          // the previous value is kept. Looked up only when something is written, to keep the lock short.
          const editorId = await this.existingUser(tx, updates.findLast((u) => u.editorId !== null)?.editorId ?? null);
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
        }
        // Stamp what this projection has seen (also when extraction failed: retrying the same bytes cannot help, and
        // the sweeper must not pick them up forever). Rows committed after our read stay unstamped.
        const unprojected = updates.filter((u) => !u.projectedAt).map((u) => u.id);
        if (unprojected.length > 0) {
          await tx.documentUpdate.updateMany({ where: { id: { in: unprojected } }, data: { projectedAt: new Date() } });
        }
        // An edit that leaves the visible content unchanged (typed and undone, formatting toggled back) writes
        // nothing: the document row, its version and `lastEditedById` stay as they are.
        return {
          documentId,
          workspaceId: before.workspaceId,
          contentVersion,
          contentChanged,
          titleChanged: contentChanged && before.title !== content.title,
          publicationSlug: before.publication?.slug ?? null,
          pendingUpdates: updates.length,
        };
      } finally {
        doc.destroy();
      }
    }, CRDT_TX_OPTIONS);
  }

  /** Folds the log into `document_states`. Runs in a background job, see the class comment for the locking. */
  async compact(documentId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockDocument(tx, documentId);
      const { doc, updates } = await this.loadInTransaction(tx, documentId);
      try {
        // Only projected rows leave the log. Unprojected ones are also folded into the state (the doc is built from
        // every row) but stay in the log until a projection stamps them; re-applying them on load is a no-op.
        const folded = updates.filter((u) => u.projectedAt);
        const last = folded.at(-1);
        if (!last) return 0;
        const merged = Buffer.from(Y.encodeStateAsUpdate(doc));
        await tx.documentState.upsert({
          where: { documentId },
          create: { documentId, state: merged, compactedThroughUpdateId: last.id },
          update: { state: merged, compactedThroughUpdateId: last.id },
        });
        // Delete exactly what was merged: a row with a smaller id that committed after our read is kept.
        await tx.documentUpdate.deleteMany({ where: { id: { in: folded.map((u) => u.id) } } });
        this.logger.log({ event: 'collab.compacted', documentId, mergedUpdates: folded.length, bytes: merged.length });
        return folded.length;
      } finally {
        doc.destroy();
      }
    }, CRDT_TX_OPTIONS);
  }

  /**
   * Documents with updates older than `olderThanMs` that no projection has stamped yet (a lost projection job).
   * Served by the partial index on unstamped rows, which is small because projections stamp rows within seconds.
   */
  async unprojectedDocuments(olderThanMs: number, limit: number): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ document_id: string }[]>`
      SELECT DISTINCT document_id FROM document_updates
      WHERE projected_at IS NULL AND created_at < now() - make_interval(secs => ${olderThanMs / 1000}::float8)
      LIMIT ${limit}::int`;
    return rows.map((row) => row.document_id);
  }

  /** Serializes projection and compaction of one document (released automatically at commit/rollback). */
  private async lockDocument(tx: Tx, documentId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crdt:${documentId}`}, 0))`;
  }

  private async loadInTransaction(
    tx: Tx,
    documentId: string,
  ): Promise<{ doc: Y.Doc; updates: { id: bigint; editorId: string | null; projectedAt: Date | null }[] }> {
    const state = await tx.documentState.findUnique({ where: { documentId }, select: { state: true } });
    const updates = await tx.documentUpdate.findMany({
      where: { documentId },
      orderBy: { id: 'asc' },
      select: { id: true, update: true, editorId: true, projectedAt: true },
    });
    const doc = docFromState(state?.state ?? new Uint8Array(), updates.map((u) => u.update));
    return { doc, updates };
  }

  // editor_id has no foreign key (see the migration), so a deleted author must not break the projection.
  private async existingUser(tx: Tx, userId: string | null): Promise<string | null> {
    if (!userId) return null;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
    return user?.id ?? null;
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
