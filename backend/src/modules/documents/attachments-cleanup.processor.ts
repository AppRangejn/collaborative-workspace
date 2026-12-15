import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { OnApplicationBootstrap } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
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

  /** One queue, two jobs: the periodic attachment sweep and removing every file of a deleted workspace. */
  process(job: Job<{ workspaceId?: string }>): Promise<CleanupResult | number> {
    if (job.name === JOBS.CLEANUP_WORKSPACE_STORAGE) return this.cleanup.removeWorkspaceFiles(job.data.workspaceId!);
    return this.cleanup.run();
  }
}
