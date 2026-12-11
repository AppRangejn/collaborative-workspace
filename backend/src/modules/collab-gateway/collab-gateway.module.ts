import { Module } from '@nestjs/common';
import { AccessTokenModule } from '../auth/tokens/access-token.module.js';
import { DocumentAccessModule } from '../documents/access/document-access.module.js';
import { CollabSessionService } from './collab-session.service.js';
import { CollabGateway } from './collab.gateway.js';
import { CollabMetrics } from './collab.metrics.js';
import { CollabPersistenceModule } from './persistence/collab-persistence.module.js';

@Module({
  imports: [AccessTokenModule, DocumentAccessModule, CollabPersistenceModule],
  providers: [CollabGateway, CollabSessionService, CollabMetrics],
})
export class CollabGatewayModule {}
