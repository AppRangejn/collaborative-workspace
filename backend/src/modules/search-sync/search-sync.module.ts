import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { DocumentAccessModule } from '../documents/access/document-access.module.js';
import { SearchIndexProcessor } from './search-index.processor.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [DocumentAccessModule, BullModule.registerQueue({ name: QUEUES.SEARCH_INDEX })],
  controllers: [SearchController],
  providers: [SearchService, SearchIndexProcessor],
})
export class SearchSyncModule {}
