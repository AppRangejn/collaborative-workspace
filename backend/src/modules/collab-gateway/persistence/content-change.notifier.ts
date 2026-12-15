import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ClsService } from 'nestjs-cls';
import {
  CACHE_KEYS,
  DEBOUNCE_RELEASE_MARGIN_MS,
  DOCUMENT_PROJECTION_DEBOUNCE_MS,
  JOBS,
  PAGE_REVALIDATION_DEBOUNCE_MS,
  PAGE_REVALIDATION_FOLLOW_UP_MS,
  QUEUES,
  REDIS_CACHE,
  SEARCH_INDEX_DEBOUNCE_MS,
} from '../../../constants/index.js';
import { PrismaService } from '../../../infrastructure/prisma/prisma.service.js';

export interface IndexDocumentJob {
  documentId: string;
  correlationId?: string;
}

export interface DocumentJob {
  documentId: string;
  correlationId?: string;
}

export interface RevalidatePageJob {
  documentId: string;
  slug: string;
  correlationId?: string;
}

@Injectable()
export class ContentChangeNotifier {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    @Inject(REDIS_CACHE) private readonly redis: Redis,
    @InjectQueue(QUEUES.SEARCH_INDEX) private readonly searchQueue: Queue<IndexDocumentJob>,
    @InjectQueue(QUEUES.PAGE_REVALIDATION) private readonly revalidationQueue: Queue<RevalidatePageJob>,
    @InjectQueue(QUEUES.DOCUMENT_PROJECTION) private readonly projectionQueue: Queue<DocumentJob>,
    @InjectQueue(QUEUES.DOCUMENT_COMPACTION) private readonly compactionQueue: Queue<DocumentJob>,
  ) {}

  /**
   * Schedules recomputing the document projection after new updates were appended. Debounced like search indexing:
   * the deduplication key expires slightly before the delayed job starts, so a flush that lands while the job is
   * already running schedules a new job instead of being swallowed by the running one.
   */
  async enqueueProjection(documentId: string, options: { immediate?: boolean } = {}): Promise<void> {
    const job = { documentId, correlationId: this.correlationId() };
    if (options.immediate) {
      await this.projectionQueue.add(JOBS.PROJECT_DOCUMENT, job);
      return;
    }
    await this.projectionQueue.add(JOBS.PROJECT_DOCUMENT, job, {
      delay: DOCUMENT_PROJECTION_DEBOUNCE_MS,
      deduplication: { id: `project:${documentId}`, ttl: DOCUMENT_PROJECTION_DEBOUNCE_MS - DEBOUNCE_RELEASE_MARGIN_MS },
    });
  }

  /** One pending compaction per document is enough: it merges whatever the log holds when it runs. */
  async enqueueCompaction(documentId: string): Promise<void> {
    await this.compactionQueue.add(
      JOBS.COMPACT_DOCUMENT,
      { documentId, correlationId: this.correlationId() },
      { deduplication: { id: `compact:${documentId}` } },
    );
  }

  async contentChanged(
    documentId: string,
    workspaceId: string,
    options: { treeChanged: boolean; publicationSlug?: string | null },
  ): Promise<void> {
    const tasks: Promise<unknown>[] = [this.enqueueIndex(documentId)];
    if (options.treeChanged) tasks.push(this.invalidateTree(workspaceId));
    const slug = options.publicationSlug !== undefined ? options.publicationSlug : await this.publicationSlug(documentId);
    if (slug) tasks.push(this.enqueueRevalidation(documentId, slug));
    await Promise.all(tasks);
  }

  private async publicationSlug(documentId: string): Promise<string | null> {
    const publication = await this.prisma.documentPublication.findUnique({ where: { documentId }, select: { slug: true } });
    return publication?.slug ?? null;
  }

  async invalidateTree(workspaceId: string): Promise<void> {
    await this.redis.incr(CACHE_KEYS.treeVersion(workspaceId));
  }

  async enqueueIndex(documentId: string): Promise<void> {
    await this.searchQueue.add(
      JOBS.INDEX_DOCUMENT,
      { documentId, correlationId: this.correlationId() },
      {
        delay: SEARCH_INDEX_DEBOUNCE_MS,
        deduplication: { id: `index:${documentId}`, ttl: SEARCH_INDEX_DEBOUNCE_MS - DEBOUNCE_RELEASE_MARGIN_MS },
      },
    );
  }

  async invalidatePublicPage(slug: string): Promise<void> {
    await this.redis.incr(CACHE_KEYS.publicPageVersion(slug));
  }

  async enqueueRevalidation(documentId: string, slug: string, options: { immediate?: boolean } = {}): Promise<void> {
    await this.invalidatePublicPage(slug);
    const job = { documentId, slug, correlationId: this.correlationId() };
    if (!options.immediate) {
      await this.revalidationQueue.add(JOBS.REVALIDATE_PUBLIC_PAGE, job, {
        delay: PAGE_REVALIDATION_DEBOUNCE_MS,
        deduplication: { id: `revalidate:${slug}`, ttl: PAGE_REVALIDATION_DEBOUNCE_MS - DEBOUNCE_RELEASE_MARGIN_MS },
      });
      return;
    }
    await this.revalidationQueue.add(JOBS.REVALIDATE_PUBLIC_PAGE, job);
    await this.revalidationQueue.add(JOBS.REVALIDATE_PUBLIC_PAGE, job, {
      delay: PAGE_REVALIDATION_FOLLOW_UP_MS,
      deduplication: { id: `revalidate-follow-up:${slug}`, ttl: PAGE_REVALIDATION_FOLLOW_UP_MS, extend: true, replace: true },
    });
  }

  private correlationId(): string | undefined {
    return this.cls.isActive() ? this.cls.getId() : undefined;
  }
}
