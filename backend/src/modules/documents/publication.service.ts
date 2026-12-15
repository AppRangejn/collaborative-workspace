import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { frontendConfig } from '../../config/index.js';
import { NotFoundAppException } from '../../common/exceptions/index.js';
import { uniqueSlug } from '../../common/utils/slug.util.js';
import { CACHE_KEYS, CACHE_TTL_SECONDS, REDIS_CACHE } from '../../constants/index.js';
import { Prisma, type DocumentPublication } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { readThroughVersionedCache } from '../../infrastructure/redis/versioned-cache.js';
import { CollabBusService } from '../collab-gateway/bus/collab-bus.service.js';
import { ContentChangeNotifier } from '../collab-gateway/persistence/content-change.notifier.js';
import { DocumentProjectionService } from '../collab-gateway/persistence/document-projection.service.js';
import { DocumentAccessService } from './access/document-access.service.js';
import { sanitizeBlocks } from './content/sanitize.js';
import { summarize } from './content/ydoc-content.js';
import { PublicationInfoDto } from './dto/document.dto.js';
import { PublicPageDto } from './dto/public-page.dto.js';

const PUBLISH_SLUG_ATTEMPTS = 3;

@Injectable()
export class PublicationService {
  private readonly logger = new Logger(PublicationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
    private readonly collabBus: CollabBusService,
    private readonly notifier: ContentChangeNotifier,
    private readonly projection: DocumentProjectionService,
    @Inject(REDIS_CACHE) private readonly redis: Redis,
    @Inject(frontendConfig.KEY) private readonly frontend: ConfigType<typeof frontendConfig>,
  ) {}

  async publish(userId: string, documentId: string): Promise<PublicationInfoDto> {
    const access = await this.access.require({ userId, documentId }, 'manage');
    const flushOutcome = await this.collabBus.requestFlush(documentId);
    // The flush only appends to the update log; `content_blocks` is rebuilt by a debounced background job. Publishing
    // is a rare, explicit action, so project inline: otherwise the first public read can see a stale (or empty) page.
    // The projection is idempotent and takes the per-document lock, so it is safe next to the background job.
    await this.projection.project(documentId);

    const document = await this.prisma.document.findUniqueOrThrow({
      where: { id: documentId },
      select: { title: true, publication: true },
    });
    const publication = document.publication ?? (await this.createPublication(documentId, document.title, userId));

    await Promise.all([
      // Content was projected inline above; later edits converge through the regular projection job.
      this.notifier.enqueueRevalidation(documentId, publication.slug, { immediate: true }),
      this.notifier.invalidateTree(access.workspaceId),
    ]);
    this.logger.log({
      event: 'document.published',
      documentId,
      slug: publication.slug,
      userId,
      flushOutcome,
      alreadyPublished: document.publication !== null,
    });
    return this.toInfo(publication);
  }

  private async createPublication(documentId: string, title: string, userId: string): Promise<DocumentPublication> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.documentPublication.create({
          data: { documentId, slug: uniqueSlug(title), publishedById: userId },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
        const existing = await this.prisma.documentPublication.findUnique({ where: { documentId } });
        if (existing) return existing;
        if (attempt >= PUBLISH_SLUG_ATTEMPTS) throw error;
      }
    }
  }

  async unpublish(userId: string, documentId: string): Promise<void> {
    const access = await this.access.require({ userId, documentId }, 'manage');
    const publication = await this.prisma.documentPublication.findUnique({ where: { documentId } });
    if (!publication) throw new NotFoundAppException('Publication');
    await this.prisma.documentPublication.delete({ where: { documentId } });
    await Promise.all([
      this.notifier.enqueueRevalidation(documentId, publication.slug, { immediate: true }),
      this.notifier.invalidateTree(access.workspaceId),
    ]);
    this.logger.log({ event: 'document.unpublished', documentId, slug: publication.slug, userId });
  }

  async publicPage(slug: string): Promise<PublicPageDto> {
    return readThroughVersionedCache(
      this.redis,
      {
        versionKey: CACHE_KEYS.publicPageVersion(slug),
        prefix: CACHE_KEYS.publicPagePrefix(slug),
        ttlSeconds: CACHE_TTL_SECONDS.PUBLIC_PAGE,
      },
      () => this.loadPublicPage(slug),
    );
  }

  private async loadPublicPage(slug: string): Promise<PublicPageDto> {
    const publication = await this.prisma.documentPublication.findUnique({
      where: { slug },
      include: {
        document: { select: { title: true, contentText: true, contentBlocks: true, contentVersion: true, updatedAt: true, deletedAt: true } },
      },
    });
    if (!publication || publication.document.deletedAt) throw new NotFoundAppException('Page');

    return {
      slug,
      title: publication.document.title || 'Untitled',
      description: summarize(publication.document.contentText),
      blocks: sanitizeBlocks(publication.document.contentBlocks),
      contentVersion: publication.document.contentVersion,
      publishedAt: publication.publishedAt.toISOString(),
      updatedAt: publication.document.updatedAt.toISOString(),
    };
  }

  toInfo(publication: { slug: string; publishedAt: Date }): PublicationInfoDto {
    return {
      slug: publication.slug,
      url: `${this.frontend.url}/p/${publication.slug}`,
      publishedAt: publication.publishedAt.toISOString(),
    };
  }
}
