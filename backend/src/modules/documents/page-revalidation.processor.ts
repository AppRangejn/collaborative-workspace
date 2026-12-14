import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Job } from 'bullmq';
import { frontendConfig } from '../../config/index.js';
import { QUEUES, QUEUE_WORKER_OPTIONS } from '../../constants/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ContentChangeNotifier } from '../collab-gateway/persistence/content-change.notifier.js';
import type { RevalidatePageJob } from '../collab-gateway/persistence/content-change.notifier.js';

export const REVALIDATE_SECRET_HEADER = 'x-revalidate-secret';
const REQUEST_TIMEOUT_MS = 5_000;

@Processor(QUEUES.PAGE_REVALIDATION, QUEUE_WORKER_OPTIONS)
export class PageRevalidationProcessor extends WorkerHost {
  private readonly logger = new Logger(PageRevalidationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: ContentChangeNotifier,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
  ) {
    super();
  }

  async process(job: Job<RevalidatePageJob>): Promise<void> {
    const { documentId, slug, correlationId } = job.data;
    const document = await this.prisma.document.findUnique({ where: { id: documentId }, select: { contentVersion: true } });
    await this.notifier.invalidatePublicPage(slug);

    const response = await fetch(`${this.frontend.internalUrl}/api/revalidate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [REVALIDATE_SECRET_HEADER]: this.frontend.revalidateSecret,
        ...(correlationId && { 'x-correlation-id': correlationId }),
      },
      body: JSON.stringify({ slug }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Revalidation of /p/${slug} failed with HTTP ${response.status}`);
    }

    if (document) {
      await this.prisma.documentPublication.updateMany({
        where: { documentId, slug, revalidatedVersion: { lt: document.contentVersion } },
        data: { revalidatedVersion: document.contentVersion, revalidatedAt: new Date() },
      });
    }
    this.logger.log({
      event: 'page.revalidated',
      documentId,
      slug,
      version: document?.contentVersion ?? null,
      attempt: job.attemptsMade + 1,
      correlationId,
    });
  }
}
