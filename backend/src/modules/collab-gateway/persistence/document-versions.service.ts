import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import * as Y from 'yjs';
import { AppException, ErrorCode, NotFoundAppException } from '../../../common/exceptions/index.js';
import {
  COLLAB_AUTO_SNAPSHOTS_KEPT,
  COLLAB_MANUAL_SNAPSHOTS_KEPT,
  COLLAB_RESTORE_BACKUPS_KEPT,
  COLLAB_VERSIONS_LISTED,
  YDOC_FIELDS,
} from '../../../constants/index.js';
import { SnapshotReason } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';
import type { DocumentContent } from '../../documents/content/block.types.js';
import { docFromState, extractDocumentContent } from '../../documents/content/ydoc-content.js';
import { CollabBusService } from '../bus/collab-bus.service.js';
import { ContentChangeNotifier } from './content-change.notifier.js';
import { CrdtStoreService } from './crdt-store.service.js';

export interface SnapshotSummary {
  id: string;
  title: string;
  reason: SnapshotReason;
  contentVersion: number;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}

const RESTORE_ORIGIN = 'restore';

export const SNAPSHOTS_KEPT: Readonly<Record<SnapshotReason, number>> = {
  [SnapshotReason.AUTO]: COLLAB_AUTO_SNAPSHOTS_KEPT,
  [SnapshotReason.MANUAL]: COLLAB_MANUAL_SNAPSHOTS_KEPT,
  [SnapshotReason.BEFORE_RESTORE]: COLLAB_RESTORE_BACKUPS_KEPT,
};

const unsavedLiveChanges = () =>
  new AppException(
    HttpStatus.SERVICE_UNAVAILABLE,
    ErrorCode.ServiceUnavailable,
    'Recent edits of this page could not be saved yet. Try again in a few seconds.',
  );

export function buildRestoreUpdate(current: Y.Doc, target: Y.Doc): Uint8Array {
  const before = Y.encodeStateVector(current);
  current.transact(() => {
    const fragment = current.getXmlFragment(YDOC_FIELDS.CONTENT);
    fragment.delete(0, fragment.length);
    const nodes = target
      .getXmlFragment(YDOC_FIELDS.CONTENT)
      .toArray()
      .filter((node): node is Y.XmlElement | Y.XmlText => node instanceof Y.XmlElement || node instanceof Y.XmlText)
      .map((node) => node.clone());
    fragment.insert(0, nodes);

    const title = current.getText(YDOC_FIELDS.TITLE);
    title.delete(0, title.length);
    title.insert(0, target.getText(YDOC_FIELDS.TITLE).toJSON());
  }, RESTORE_ORIGIN);
  return Y.encodeStateAsUpdate(current, before);
}

@Injectable()
export class DocumentVersionsService {
  private readonly logger = new Logger(DocumentVersionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CrdtStoreService,
    private readonly bus: CollabBusService,
    private readonly notifier: ContentChangeNotifier,
  ) {}

  async createSnapshot(
    documentId: string,
    doc: Y.Doc,
    reason: SnapshotReason,
    createdById: string | null,
  ): Promise<SnapshotSummary> {
    const content = extractDocumentContent(doc);
    const document = await this.prisma.document.findUniqueOrThrow({
      where: { id: documentId },
      select: { contentVersion: true },
    });
    const snapshot = await this.prisma.documentSnapshot.create({
      data: {
        documentId,
        state: Buffer.from(Y.encodeStateAsUpdate(doc)),
        title: content.title,
        contentVersion: document.contentVersion,
        reason,
        createdById,
      },
      include: { createdBy: { select: { id: true, name: true } } },
    });
    await this.pruneSnapshots(documentId, reason);
    this.logger.log({ event: 'collab.snapshot_created', documentId, snapshotId: snapshot.id, reason });
    return snapshot;
  }

  async createFromStorage(documentId: string, reason: SnapshotReason, createdById: string | null): Promise<SnapshotSummary> {
    await this.flushLiveSessions(documentId);
    const unchanged = await this.latestUnchanged(documentId, reason);
    if (unchanged) return unchanged;
    const { doc } = await this.store.load(documentId);
    try {
      return await this.createSnapshot(documentId, doc, reason, createdById);
    } finally {
      doc.destroy();
    }
  }

  private async latestUnchanged(documentId: string, reason: SnapshotReason): Promise<SnapshotSummary | null> {
    const [latest, document] = await Promise.all([
      this.prisma.documentSnapshot.findFirst({
        where: { documentId, reason },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          reason: true,
          contentVersion: true,
          createdAt: true,
          createdBy: { select: { id: true, name: true } },
        },
      }),
      this.prisma.document.findUniqueOrThrow({ where: { id: documentId }, select: { contentVersion: true } }),
    ]);
    return latest && latest.contentVersion === document.contentVersion ? latest : null;
  }

  async lastSnapshotAt(documentId: string): Promise<Date | null> {
    const last = await this.prisma.documentSnapshot.findFirst({
      where: { documentId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return last?.createdAt ?? null;
  }

  list(documentId: string): Promise<SnapshotSummary[]> {
    return this.prisma.documentSnapshot.findMany({
      where: { documentId },
      orderBy: { createdAt: 'desc' },
      take: COLLAB_VERSIONS_LISTED,
      select: {
        id: true,
        title: true,
        reason: true,
        contentVersion: true,
        createdAt: true,
        createdBy: { select: { id: true, name: true } },
      },
    });
  }

  async content(documentId: string, snapshotId: string): Promise<{ summary: SnapshotSummary; content: DocumentContent }> {
    const snapshot = await this.prisma.documentSnapshot.findFirst({
      where: { id: snapshotId, documentId },
      include: { createdBy: { select: { id: true, name: true } } },
    });
    if (!snapshot) throw new NotFoundAppException('Version');
    const doc = docFromState(snapshot.state);
    try {
      return { summary: snapshot, content: extractDocumentContent(doc) };
    } finally {
      doc.destroy();
    }
  }

  async restore(documentId: string, snapshotId: string, userId: string): Promise<SnapshotSummary> {
    const snapshot = await this.prisma.documentSnapshot.findFirst({ where: { id: snapshotId, documentId } });
    if (!snapshot) throw new NotFoundAppException('Version');

    await this.flushLiveSessions(documentId);
    const { doc: current } = await this.store.load(documentId);
    const target = docFromState(snapshot.state);
    try {
      const backup = await this.createSnapshot(documentId, current, SnapshotReason.BEFORE_RESTORE, userId);
      const update = buildRestoreUpdate(current, target);
      const change = await this.store.persist(documentId, update, userId);
      await this.bus.publish({
        type: 'document-update',
        documentId,
        update: Buffer.from(update).toString('base64'),
        origin: this.bus.instanceId,
        stored: true,
      });
      await this.notifier.contentChanged(documentId, change.workspaceId, {
        treeChanged: change.titleChanged,
        publicationSlug: change.publicationSlug,
      });
      this.logger.log({ event: 'collab.version_restored', documentId, snapshotId, backupSnapshotId: backup.id, userId });
      return backup;
    } finally {
      current.destroy();
      target.destroy();
    }
  }

  private async flushLiveSessions(documentId: string): Promise<void> {
    const outcome = await this.bus.requestFlush(documentId);
    if (outcome === 'failed') {
      this.logger.warn({ event: 'collab.flush_failed_before_version_change', documentId });
      throw unsavedLiveChanges();
    }
  }

  private async pruneSnapshots(documentId: string, reason: SnapshotReason): Promise<void> {
    const stale = await this.prisma.documentSnapshot.findMany({
      where: { documentId, reason },
      orderBy: { createdAt: 'desc' },
      skip: SNAPSHOTS_KEPT[reason],
      select: { id: true },
    });
    if (stale.length > 0) {
      await this.prisma.documentSnapshot.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
    }
  }
}
