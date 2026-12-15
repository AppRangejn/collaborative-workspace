import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../../constants/index.js';
import { CollabBusModule } from '../bus/collab-bus.module.js';
import { ContentChangeNotifier } from './content-change.notifier.js';
import { CrdtStoreService } from './crdt-store.service.js';
import { DocumentProjectionService } from './document-projection.service.js';
import { DocumentVersionsService } from './document-versions.service.js';

@Module({
  imports: [
    CollabBusModule,
    BullModule.registerQueue(
      { name: QUEUES.SEARCH_INDEX },
      { name: QUEUES.PAGE_REVALIDATION },
      { name: QUEUES.DOCUMENT_PROJECTION },
      { name: QUEUES.DOCUMENT_COMPACTION },
    ),
  ],
  providers: [CrdtStoreService, ContentChangeNotifier, DocumentProjectionService, DocumentVersionsService],
  exports: [CrdtStoreService, ContentChangeNotifier, DocumentProjectionService, DocumentVersionsService, CollabBusModule],
})
export class CollabPersistenceModule {}
