import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { QUEUES } from '../../constants/index.js';
import { DocumentAccessModule } from '../documents/access/document-access.module.js';
import { CollabPersistenceService } from './collab-persistence.service.js';
import { CollabGateway } from './collab.gateway.js';

@Module({
  imports: [
    JwtModule.register({}),
    DocumentAccessModule,
    BullModule.registerQueue(
      { name: QUEUES.SEARCH_INDEX },
      { name: QUEUES.PAGE_REVALIDATION },
      { name: QUEUES.DOCUMENT_SNAPSHOT },
    ),
  ],
  providers: [CollabGateway, CollabPersistenceService],
})
export class CollabGatewayModule {}
