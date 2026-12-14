import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { THROTTLE } from '../../constants/index.js';
import { trackByUser } from '../../infrastructure/throttler/throttle-trackers.js';
import { SearchQueryDto, SearchResultDto } from './dto/search.dto.js';
import { SearchService } from './search.service.js';

@ApiTags('search')
@ApiBearerAuth()
@Controller('workspaces/:workspaceId/search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @Throttle({ default: { ...THROTTLE.SEARCH, getTracker: trackByUser } })
  @ApiOkResponse({ type: [SearchResultDto] })
  @ApiTooManyRequestsResponse()
  search(
    @CurrentUser() user: AuthUser,
    @Param('workspaceId', new ParseUUIDPipe({ version: '7' })) workspaceId: string,
    @Query() query: SearchQueryDto,
  ): Promise<SearchResultDto[]> {
    return this.searchService.search(user.id, workspaceId, query);
  }
}
