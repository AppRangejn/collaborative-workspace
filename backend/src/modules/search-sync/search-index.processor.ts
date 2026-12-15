import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUES, QUEUE_WORKER_OPTIONS } from '../../constants/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { IndexDocumentJob } from '../collab-gateway/persistence/content-change.notifier.js';
import { SEARCH_CONFIG } from './search-query.js';

const MAX_INDEXED_CHARS = 500_000;
/** Trigram matching covers the title and the start of the text, which keeps the trigram index small. */
const MAX_TRIGRAM_CHARS = 50_000;

@Processor(QUEUES.SEARCH_INDEX, { ...QUEUE_WORKER_OPTIONS, concurrency: 4 })
export class SearchIndexProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchIndexProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(job: Job<IndexDocumentJob>): Promise<void> {
    const { documentId, correlationId } = job.data;
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { workspaceId: true, title: true, contentText: true, contentVersion: true, deletedAt: true },
    });

    if (!document || document.deletedAt) {
      await this.prisma.$executeRaw`DELETE FROM document_search_index WHERE document_id = ${documentId}::uuid`;
      this.logger.log({ event: 'search.removed', documentId, correlationId });
      return;
    }

    const updated = await this.prisma.$executeRaw`
      INSERT INTO document_search_index (document_id, workspace_id, search_vector, search_text, indexed_version, indexed_at)
      VALUES (
        ${documentId}::uuid,
        ${document.workspaceId}::uuid,
        setweight(to_tsvector(${SEARCH_CONFIG}::regconfig, ${document.title}), 'A') ||
          setweight(to_tsvector(${SEARCH_CONFIG}::regconfig, ${document.contentText.slice(0, MAX_INDEXED_CHARS)}), 'B'),
        unaccent(lower(${`${document.title} ${document.contentText.slice(0, MAX_TRIGRAM_CHARS)}`.normalize('NFKC')})),
        ${document.contentVersion},
        now()
      )
      ON CONFLICT (document_id) DO UPDATE
        SET search_vector = EXCLUDED.search_vector,
            search_text = EXCLUDED.search_text,
            workspace_id = EXCLUDED.workspace_id,
            indexed_version = EXCLUDED.indexed_version,
            indexed_at = now()
        WHERE document_search_index.indexed_version < EXCLUDED.indexed_version
           OR document_search_index.workspace_id <> EXCLUDED.workspace_id`;

    this.logger.log({
      event: updated === 1 ? 'search.indexed' : 'search.index_skipped_stale',
      documentId,
      version: document.contentVersion,
      correlationId,
    });
  }
}
