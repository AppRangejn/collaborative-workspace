import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { PlanLimitsModule } from '../billing/plan-limits/plan-limits.module.js';
import { CollabPersistenceModule } from '../collab-gateway/persistence/collab-persistence.module.js';
import { WorkspaceAccessModule } from './access/workspace-access.module.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitationsService } from './invitations.service.js';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';

@Module({
  imports: [
    WorkspaceAccessModule,
    PlanLimitsModule,
    CollabPersistenceModule,
    BullModule.registerQueue({ name: QUEUES.NOTIFICATIONS }, { name: QUEUES.STORAGE_CLEANUP }),
  ],
  controllers: [WorkspacesController, InvitationsController],
  providers: [WorkspacesService, InvitationsService],
})
export class WorkspacesModule {}
