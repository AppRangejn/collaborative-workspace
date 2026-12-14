import { Injectable, Logger } from '@nestjs/common';
import {
  PENDING_UPLOAD_TTL_MS,
  STORAGE_CLEANUP_PAGE_SIZE,
  UNREFERENCED_ATTACHMENT_GRACE_MS,
} from '../../constants/index.js';
import { AttachmentStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { StorageService, UPLOADS_PREFIX } from '../../infrastructure/storage/storage.service.js';
import { PlanLimitsService } from '../billing/plan-limits/plan-limits.service.js';
import type { Block } from './content/block.types.js';
import { docFromState, extractDocumentContent } from './content/ydoc-content.js';

export interface CleanupResult {
  expiredUploads: number;
  orphanUploads: number;
  removedAttachments: number;
  freedBytes: number;
}

interface Candidate {
  id: string;
  workspaceId: string;
  documentId: string;
  storageKey: string;
  sizeBytes: bigint;
}

export function referencedAttachmentIds(blocks: Block[]): Set<string> {
  const ids = new Set<string>();
  for (const block of blocks) if (block.type === 'image') ids.add(block.attachmentId);
  return ids;
}

@Injectable()
export class AttachmentsCleanupService {
  private readonly logger = new Logger(AttachmentsCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async run(now = Date.now()): Promise<CleanupResult> {
    const expiredUploads = await this.removeExpiredUploads(new Date(now - PENDING_UPLOAD_TTL_MS));
    const orphanUploads = await this.removeOrphanUploads(new Date(now - PENDING_UPLOAD_TTL_MS));
    const { removed, freedBytes } = await this.removeUnreferenced(new Date(now - UNREFERENCED_ATTACHMENT_GRACE_MS));
    const result = { expiredUploads, orphanUploads, removedAttachments: removed, freedBytes };
    this.logger.log({ event: 'storage.cleanup_finished', ...result });
    return result;
  }

  private async removeExpiredUploads(createdBefore: Date): Promise<number> {
    const stale = await this.prisma.attachment.findMany({
      where: { status: AttachmentStatus.PENDING, createdAt: { lt: createdBefore } },
      select: { id: true, storageKey: true },
      take: STORAGE_CLEANUP_PAGE_SIZE,
    });
    let removed = 0;
    for (const attachment of stale) {
      await this.deleteObject(attachment.storageKey);
      const { count } = await this.prisma.attachment.deleteMany({
        where: { id: attachment.id, status: AttachmentStatus.PENDING },
      });
      removed += count;
    }
    return removed;
  }

  private async removeOrphanUploads(modifiedBefore: Date): Promise<number> {
    const objects = await this.storage.listOlderThan(UPLOADS_PREFIX, modifiedBefore);
    let removed = 0;
    for (let start = 0; start < objects.length; start += STORAGE_CLEANUP_PAGE_SIZE) {
      const keys = objects.slice(start, start + STORAGE_CLEANUP_PAGE_SIZE).map((object) => object.key);
      const pending = await this.prisma.attachment.findMany({
        where: { storageKey: { in: keys }, status: AttachmentStatus.PENDING },
        select: { storageKey: true },
      });
      const keep = new Set(pending.map((attachment) => attachment.storageKey));
      for (const key of keys) {
        if (keep.has(key)) continue;
        await this.deleteObject(key);
        removed += 1;
      }
    }
    return removed;
  }

  private async removeUnreferenced(uploadedBefore: Date): Promise<{ removed: number; freedBytes: number }> {
    let removed = 0;
    let freedBytes = 0;
    let cursor: string | undefined;
    for (;;) {
      const page: Candidate[] = await this.prisma.attachment.findMany({
        where: { status: AttachmentStatus.UPLOADED, uploadedAt: { lt: uploadedBefore } },
        select: { id: true, workspaceId: true, documentId: true, storageKey: true, sizeBytes: true },
        orderBy: { id: 'asc' },
        take: STORAGE_CLEANUP_PAGE_SIZE,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      });
      if (page.length === 0) break;
      cursor = page.at(-1)?.id;

      const snapshotRefs = new Map<string, Set<string>>();
      const inContent = await this.referencedInContent([...new Set(page.map((attachment) => attachment.workspaceId))]);
      for (const attachment of page) {
        if (inContent.has(attachment.id) || (await this.referencedInSnapshots(attachment, snapshotRefs))) continue;
        if (await this.removeAttachment(attachment)) {
          removed += 1;
          freedBytes += Number(attachment.sizeBytes);
        }
      }
      if (page.length < STORAGE_CLEANUP_PAGE_SIZE) break;
    }
    return { removed, freedBytes };
  }

  private async referencedInContent(workspaceIds: string[]): Promise<Set<string>> {
    const rows = await this.prisma.$queryRaw<{ id: string | null }[]>`
      SELECT DISTINCT lower(block->>'attachmentId') AS id
      FROM documents d
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(d.content_blocks) = 'array' THEN d.content_blocks ELSE '[]'::jsonb END
      ) AS block
      WHERE d.workspace_id = ANY(${workspaceIds}::uuid[]) AND block->>'type' = 'image'`;
    return new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
  }

  private async referencedInSnapshots(attachment: Candidate, snapshotRefs: Map<string, Set<string>>): Promise<boolean> {
    let refs = snapshotRefs.get(attachment.documentId);
    if (!refs) {
      refs = await this.snapshotReferences(attachment.documentId);
      snapshotRefs.set(attachment.documentId, refs);
    }
    return refs.has(attachment.id);
  }

  private async snapshotReferences(documentId: string): Promise<Set<string>> {
    const snapshots = await this.prisma.documentSnapshot.findMany({ where: { documentId }, select: { state: true } });
    const ids = new Set<string>();
    for (const snapshot of snapshots) {
      const doc = docFromState(snapshot.state);
      try {
        for (const id of referencedAttachmentIds(extractDocumentContent(doc).blocks)) ids.add(id);
      } finally {
        doc.destroy();
      }
    }
    return ids;
  }

  private async removeAttachment(attachment: Candidate): Promise<boolean> {
    const deleted = await this.prisma.$transaction(async (tx) => {
      await this.planLimits.lockPlan(tx, attachment.workspaceId);
      const { count } = await tx.attachment.deleteMany({
        where: { id: attachment.id, status: AttachmentStatus.UPLOADED },
      });
      if (count === 0) return false;
      await tx.$executeRaw`
        UPDATE workspaces
        SET storage_used_bytes = GREATEST(storage_used_bytes - ${attachment.sizeBytes}, 0)
        WHERE id = ${attachment.workspaceId}::uuid`;
      return true;
    });
    if (!deleted) return false;
    await this.deleteObject(attachment.storageKey);
    this.logger.log({
      event: 'attachment.removed_unreferenced',
      attachmentId: attachment.id,
      documentId: attachment.documentId,
      bytes: Number(attachment.sizeBytes),
    });
    return true;
  }

  private async deleteObject(key: string): Promise<void> {
    await this.storage.deleteObject(key).catch((error: unknown) =>
      this.logger.warn({ event: 'storage.object_delete_failed', key, error: String(error) }),
    );
  }
}
