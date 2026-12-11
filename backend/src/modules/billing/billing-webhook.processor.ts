import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUES } from '../../constants/index.js';
import { BillingEventsService, ProcessBillingEventJob, ProcessOutcome } from './billing-events.service.js';

@Processor(QUEUES.BILLING_WEBHOOK)
export class BillingWebhookProcessor extends WorkerHost {
  constructor(private readonly events: BillingEventsService) {
    super();
  }

  process(job: Job<ProcessBillingEventJob>): Promise<ProcessOutcome> {
    return this.events.process(job.data.billingEventId, job.data.correlationId);
  }
}
