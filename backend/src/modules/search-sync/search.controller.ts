import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SearchSyncService } from './search-sync.service.js';

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(private readonly searchSyncService: SearchSyncService) {}
}
