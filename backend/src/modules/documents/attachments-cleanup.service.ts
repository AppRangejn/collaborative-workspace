import { Injectable, Logger } from '@nestjs/common';
import {
  PENDING_UPLOAD_TTL_MS,
  STORAGE_CLEANUP_PAGE_SIZE,
  UNREFERENCED_ATTACHMENT_GRACE_MS,
} from '../../constants/index.js';
import { AttachmentStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { PlanLimitsService } from '../billing/plan-limits/plan-limits.service.js';
import type { Block } from './content/block.types.js';
import { docFromState, extractDocumentContent } from './content/ydoc-content.js';

export interface CleanupResult {
  expiredUploads: number;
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
    const { removed, freedBytes } = await this.removeUnreferenced(new Date(now - UNREFERENCED_ATTACHMENT_GRACE_MS));
    const result = { expiredUploads, removedAttachments: removed, freedBytes };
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
      for (const attachment of page) {
        if (await this.isReferenced(attachment, snapshotRefs)) continue;
        if (await this.removeAttachment(attachment)) {
          removed += 1;
          freedBytes += Number(attachment.sizeBytes);
        }
      }
      if (page.length < STORAGE_CLEANUP_PAGE_SIZE) break;
    }
    return { removed, freedBytes };
  }

  private async isReferenced(attachment: Candidate, snapshotRefs: Map<string, Set<string>>): Promise<boolean> {
    const inContent = await this.prisma.$queryRaw<{ found: number }[]>`
      SELECT 1 AS found FROM documents
      WHERE workspace_id = ${attachment.workspaceId}::uuid
        AND content_blocks::text LIKE ${`%${attachment.id}%`}
      LIMIT 1`;
    if (inContent.length > 0) return true;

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
