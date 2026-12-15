import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { JOBS, QUEUES, QUEUE_WORKER_OPTIONS, UNPROJECTED_SWEEP_EVERY_MS } from '../../constants/index.js';
import type { DocumentJob } from '../collab-gateway/persistence/content-change.notifier.js';
import { DocumentProjectionService } from '../collab-gateway/persistence/document-projection.service.js';

/**
 * Recomputes title/text/blocks of a document from its CRDT log after edits, off the editing write path.
 * A real change then fans out like before: search indexing, tree cache invalidation, public page revalidation.
 * The same queue runs the periodic sweep that re-enqueues projections lost after an append.
 */
@Processor(QUEUES.DOCUMENT_PROJECTION, { ...QUEUE_WORKER_OPTIONS, concurrency: 4 })
export class DocumentProjectionProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(DocumentProjectionProcessor.name);

  constructor(
    private readonly projection: DocumentProjectionService,
    @InjectQueue(QUEUES.DOCUMENT_PROJECTION) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      JOBS.SWEEP_UNPROJECTED_UPDATES,
      { every: UNPROJECTED_SWEEP_EVERY_MS },
      { name: JOBS.SWEEP_UNPROJECTED_UPDATES },
    );
  }

  async process(job: Job<DocumentJob>): Promise<void> {
    if (job.name === JOBS.SWEEP_UNPROJECTED_UPDATES) {
      await this.projection.sweepUnprojected();
      return;
    }
    const { documentId, correlationId } = job.data;
    // A retry (failed or stalled attempt) cannot tell whether the previous attempt already committed the projection,
    // so it repeats the fan-out instead of relying on `contentChanged`.
    const retried = job.attemptsMade > 0 || job.stalledCounter > 0;
    const result = await this.projection.project(documentId, { forceFanOut: retried });
    if (!result) {
      this.logger.log({ event: 'collab.projection_skipped_missing', documentId, correlationId });
      return;
    }
    this.logger.log({
      event: 'collab.projected',
      documentId,
      changed: result.contentChanged,
      retried,
      version: result.contentVersion,
      pendingUpdates: result.pendingUpdates,
      correlationId,
    });
  }
}
