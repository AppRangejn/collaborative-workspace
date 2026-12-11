import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { SearchSyncService } from './search-sync.service.js';
import { SearchController } from './search.controller.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.SEARCH_INDEX })],
  controllers: [SearchController],
  providers: [SearchSyncService],
})
export class SearchSyncModule {}
