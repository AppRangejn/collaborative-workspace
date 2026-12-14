import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import { JOBS, QUEUES, QUEUE_WORKER_OPTIONS, STORAGE_CLEANUP_EVERY_MS } from '../../constants/index.js';
import { AttachmentsCleanupService, CleanupResult } from './attachments-cleanup.service.js';

@Processor(QUEUES.STORAGE_CLEANUP, QUEUE_WORKER_OPTIONS)
export class AttachmentsCleanupProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly cleanup: AttachmentsCleanupService,
    @InjectQueue(QUEUES.STORAGE_CLEANUP) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(JOBS.CLEANUP_STORAGE, { every: STORAGE_CLEANUP_EVERY_MS }, { name: JOBS.CLEANUP_STORAGE });
  }

  process(): Promise<CleanupResult> {
    return this.cleanup.run();
  }
}
