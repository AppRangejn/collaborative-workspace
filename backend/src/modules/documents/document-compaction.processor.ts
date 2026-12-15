import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUES, QUEUE_WORKER_OPTIONS } from '../../constants/index.js';
import type { DocumentJob } from '../collab-gateway/persistence/content-change.notifier.js';
import { CrdtStoreService } from '../collab-gateway/persistence/crdt-store.service.js';

/** Folds a document's update log into its compacted state in the background (never inside a flush). */
@Processor(QUEUES.DOCUMENT_COMPACTION, { ...QUEUE_WORKER_OPTIONS, concurrency: 2 })
export class DocumentCompactionProcessor extends WorkerHost {
  constructor(private readonly store: CrdtStoreService) {
    super();
  }

  async process(job: Job<DocumentJob>): Promise<void> {
    await this.store.compact(job.data.documentId);
  }
}
