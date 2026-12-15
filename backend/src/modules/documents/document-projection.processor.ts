import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUES, QUEUE_WORKER_OPTIONS } from '../../constants/index.js';
import { ContentChangeNotifier, type DocumentJob } from '../collab-gateway/persistence/content-change.notifier.js';
import { CrdtStoreService } from '../collab-gateway/persistence/crdt-store.service.js';

/**
 * Recomputes title/text/blocks of a document from its CRDT log after edits, off the editing write path.
 * A real change then fans out like before: search indexing, tree cache invalidation, public page revalidation.
 */
@Processor(QUEUES.DOCUMENT_PROJECTION, { ...QUEUE_WORKER_OPTIONS, concurrency: 4 })
export class DocumentProjectionProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentProjectionProcessor.name);

  constructor(
    private readonly store: CrdtStoreService,
    private readonly notifier: ContentChangeNotifier,
  ) {
    super();
  }

  async process(job: Job<DocumentJob>): Promise<void> {
    const { documentId, correlationId } = job.data;
    const result = await this.store.project(documentId);
    if (!result) {
      this.logger.log({ event: 'collab.projection_skipped_missing', documentId, correlationId });
      return;
    }
    if (result.contentChanged) {
      await this.notifier.contentChanged(documentId, result.workspaceId, {
        treeChanged: result.titleChanged,
        publicationSlug: result.publicationSlug,
      });
    }
    if (result.pendingUpdates >= this.store.compactionThreshold) await this.notifier.enqueueCompaction(documentId);
    this.logger.log({
      event: 'collab.projected',
      documentId,
      changed: result.contentChanged,
      version: result.contentVersion,
      pendingUpdates: result.pendingUpdates,
      correlationId,
    });
  }
}
