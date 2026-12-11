import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { WorkspaceAccessModule } from '../workspaces/access/workspace-access.module.js';
import { BillingEventsService } from './billing-events.service.js';
import { BillingWebhookProcessor } from './billing-webhook.processor.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { MockPaymentProvider } from './mock-provider/mock-payment-provider.service.js';
import { PlanLimitsModule } from './plan-limits/plan-limits.module.js';

@Module({
  imports: [WorkspaceAccessModule, PlanLimitsModule, BullModule.registerQueue({ name: QUEUES.BILLING_WEBHOOK })],
  controllers: [BillingController],
  providers: [BillingService, BillingEventsService, BillingWebhookProcessor, MockPaymentProvider],
})
export class BillingModule {}
