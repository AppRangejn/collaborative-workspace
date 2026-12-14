import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  JOBS,
  QUEUES,
  QUEUE_WORKER_OPTIONS,
  REFRESH_TOKEN_CLEANUP_BATCH,
  REFRESH_TOKEN_CLEANUP_EVERY_MS,
  REFRESH_TOKEN_CLEANUP_MAX_BATCHES,
} from '../../constants/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';

@Injectable()
export class RefreshTokensCleanupService {
  private readonly logger = new Logger(RefreshTokensCleanupService.name);

  constructor(private readonly prisma: PrismaService) {}

  async run(now = new Date()): Promise<number> {
    let removed = 0;
    for (let batch = 0; batch < REFRESH_TOKEN_CLEANUP_MAX_BATCHES; batch++) {
      const deleted = await this.prisma.$executeRaw`
        DELETE FROM refresh_tokens
        WHERE id IN (
          SELECT id FROM refresh_tokens WHERE expires_at < ${now} LIMIT ${REFRESH_TOKEN_CLEANUP_BATCH}
        )`;
      removed += deleted;
      if (deleted < REFRESH_TOKEN_CLEANUP_BATCH) break;
    }
    this.logger.log({ event: 'auth.refresh_tokens_cleaned', removed });
    return removed;
  }
}

@Processor(QUEUES.AUTH_CLEANUP, QUEUE_WORKER_OPTIONS)
export class RefreshTokensCleanupProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly cleanup: RefreshTokensCleanupService,
    @InjectQueue(QUEUES.AUTH_CLEANUP) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      JOBS.CLEANUP_REFRESH_TOKENS,
      { every: REFRESH_TOKEN_CLEANUP_EVERY_MS },
      { name: JOBS.CLEANUP_REFRESH_TOKENS },
    );
  }

  process(): Promise<number> {
    return this.cleanup.run();
  }
}
