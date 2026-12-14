import { Injectable } from '@nestjs/common';
import { NotFoundAppException } from '../../common/exceptions/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { SearchQueryDto, SearchResultDto } from './dto/search.dto.js';
import { buildTsQuery, HEADLINE_OPTIONS, HEADLINE_SOURCE_CHARS, parseHeadline } from './search-query.js';

interface SearchRow {
  id: string;
  title: string;
  parent_id: string | null;
  rank: number;
  headline: string;
}

@Injectable()
export class SearchService {
  constructor(private readonly prisma: PrismaService) {}

  async search(userId: string, workspaceId: string, query: SearchQueryDto): Promise<SearchResultDto[]> {
    const canSearch = await this.prisma.$queryRaw<{ allowed: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = ${workspaceId}::uuid AND user_id = ${userId}::uuid)
          OR EXISTS (
            SELECT 1 FROM document_shares s JOIN documents d ON d.id = s.document_id
            WHERE s.user_id = ${userId}::uuid AND d.workspace_id = ${workspaceId}::uuid
          ) AS allowed`;
    if (!canSearch[0]?.allowed) throw new NotFoundAppException('Workspace');

    const tsQuery = buildTsQuery(query.q);
    if (!tsQuery) return [];

    const rows = await this.prisma.$queryRaw<SearchRow[]>`
      WITH q AS (SELECT to_tsquery('simple', ${tsQuery}) AS query),
      hits AS (
        SELECT d.id, d.title, d.parent_id, d.content_text, d.updated_at,
               ts_rank_cd(si.search_vector, q.query) AS rank
        FROM document_search_index si
        JOIN documents d ON d.id = si.document_id AND d.deleted_at IS NULL
        CROSS JOIN q
        WHERE si.workspace_id = ${workspaceId}::uuid
          AND si.search_vector @@ q.query
          AND (
            EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = si.workspace_id AND m.user_id = ${userId}::uuid)
            OR EXISTS (SELECT 1 FROM document_shares s WHERE s.document_id = d.id AND s.user_id = ${userId}::uuid)
          )
        ORDER BY rank DESC, d.updated_at DESC
        LIMIT ${query.limit ?? 20}
      )
      SELECT hits.id, hits.title, hits.parent_id, hits.rank::float8 AS rank,
             ts_headline('simple', left(hits.content_text, ${HEADLINE_SOURCE_CHARS}::int), q.query, ${HEADLINE_OPTIONS}) AS headline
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
