import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { PlanLimitsModule } from '../billing/plan-limits/plan-limits.module.js';
import { CollabPersistenceModule } from '../collab-gateway/persistence/collab-persistence.module.js';
import { WorkspaceAccessModule } from '../workspaces/access/workspace-access.module.js';
import { DocumentAccessModule } from './access/document-access.module.js';
import { AttachmentsCleanupProcessor } from './attachments-cleanup.processor.js';
import { AttachmentsCleanupService } from './attachments-cleanup.service.js';
import { AttachmentsController } from './attachments.controller.js';
import { AttachmentsService } from './attachments.service.js';
import { DocumentCompactionProcessor } from './document-compaction.processor.js';
import { DocumentProjectionProcessor } from './document-projection.processor.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { PageRevalidationProcessor } from './page-revalidation.processor.js';
import { PublicPagesController } from './public-pages.controller.js';
import { PublicationService } from './publication.service.js';
import { SharingController } from './sharing.controller.js';
import { SharingService } from './sharing.service.js';
import { VersionsController } from './versions.controller.js';

@Module({
  imports: [
    DocumentAccessModule,
    WorkspaceAccessModule,
    PlanLimitsModule,
    CollabPersistenceModule,
    BullModule.registerQueue(
      { name: QUEUES.NOTIFICATIONS },
      { name: QUEUES.PAGE_REVALIDATION },
      { name: QUEUES.STORAGE_CLEANUP },
      { name: QUEUES.DOCUMENT_PROJECTION },
    ),
  ],
  controllers: [DocumentsController, SharingController, PublicPagesController, AttachmentsController, VersionsController],
  providers: [
    DocumentsService,
    SharingService,
    PublicationService,
    AttachmentsService,
    AttachmentsCleanupService,
    AttachmentsCleanupProcessor,
    PageRevalidationProcessor,
    DocumentProjectionProcessor,
    DocumentCompactionProcessor,
  ],
})
export class DocumentsModule {}
