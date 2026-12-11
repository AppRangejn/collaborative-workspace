import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { SearchIndexProcessor } from './search-index.processor.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.SEARCH_INDEX })],
  controllers: [SearchController],
  providers: [SearchService, SearchIndexProcessor],
})
export class SearchSyncModule {}
