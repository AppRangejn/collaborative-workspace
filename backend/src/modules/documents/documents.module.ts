import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { DocumentAccessModule } from './access/document-access.module.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';

@Module({
  imports: [
    DocumentAccessModule,
    BullModule.registerQueue(
      { name: QUEUES.SEARCH_INDEX },
      { name: QUEUES.PAGE_REVALIDATION },
    ),
  ],
  controllers: [DocumentsController],
  providers: [DocumentsService],
  exports: [DocumentsService, DocumentAccessModule],
})
export class DocumentsModule {}
