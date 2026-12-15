import { Injectable } from '@nestjs/common';
import { NotFoundAppException } from '../../common/exceptions/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { DocumentAccessService } from '../documents/access/document-access.service.js';
import { SearchQueryDto, SearchResultDto } from './dto/search.dto.js';
import { buildLooseTsQuery, HEADLINE_OPTIONS, HEADLINE_SOURCE_CHARS, parseHeadline, SEARCH_CONFIG, searchTerms } from './search-query.js';

interface SearchRow {
  id: string;
  title: string;
  parent_id: string | null;
  rank: number;
  headline: string;
}

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: DocumentAccessService,
  ) {}

  async search(userId: string, workspaceId: string, query: SearchQueryDto): Promise<SearchResultDto[]> {
    // The same resolver as the tree: restrictions and shares inherited from ancestor pages apply to results.
    const access = await this.access.workspacePermissions(userId, workspaceId);
    // With `seesEverything` the permission map may be empty (the tree is not read at all), so it is not consulted.
    const visibleIds = access.seesEverything
      ? []
      : [...access.permissions].filter(([, permissions]) => permissions.canView).map(([id]) => id);
    const seesNothing = !access.seesEverything && visibleIds.length === 0;
    if (access.workspaceRole === null && seesNothing) throw new NotFoundAppException('Workspace');

    const terms = searchTerms(query.q);
    if (terms.length === 0 || seesNothing) return [];

    // Every word must match, as a prefix in the full-text index or as a similar word (pg_trgm word_similarity,
    // `<%`, served by the trigram GIN index on search_text). Both sides are unaccented.
    const matches = terms.map((term) =>
      term.trigram
        ? Prisma.sql`(si.search_vector @@ to_tsquery(${SEARCH_CONFIG}::regconfig, ${term.prefix})
                      OR unaccent(${term.trigram}) <% si.search_text)`
        : Prisma.sql`si.search_vector @@ to_tsquery(${SEARCH_CONFIG}::regconfig, ${term.prefix})`,
    );
    const visible = access.seesEverything ? Prisma.sql`TRUE` : Prisma.sql`d.id = ANY(${visibleIds}::uuid[])`;

    const rows = await this.prisma.$queryRaw<SearchRow[]>`
      WITH q AS (SELECT to_tsquery(${SEARCH_CONFIG}::regconfig, ${buildLooseTsQuery(terms)}) AS query),
      hits AS (
        SELECT d.id, d.title, d.parent_id, d.content_text, d.updated_at,
               ts_rank_cd(si.search_vector, q.query) AS rank
        FROM document_search_index si
        JOIN documents d ON d.id = si.document_id AND d.deleted_at IS NULL
        CROSS JOIN q
        WHERE si.workspace_id = ${workspaceId}::uuid
          AND ${Prisma.join(matches, ' AND ')}
          AND ${visible}
        ORDER BY rank DESC, d.updated_at DESC
        LIMIT ${query.limit ?? 20}
      )
      SELECT hits.id, hits.title, hits.parent_id, hits.rank::float8 AS rank,
             ts_headline(${SEARCH_CONFIG}::regconfig, left(hits.content_text, ${HEADLINE_SOURCE_CHARS}::int), q.query, ${HEADLINE_OPTIONS}) AS headline
      FROM hits CROSS JOIN q
      ORDER BY hits.rank DESC, hits.updated_at DESC`;

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      parentId: row.parent_id,
      rank: Number(row.rank),
      snippet: parseHeadline(row.headline),
    }));
  }
}
