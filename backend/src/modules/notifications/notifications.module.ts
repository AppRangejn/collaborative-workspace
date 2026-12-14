import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { DocumentAccessModule } from '../documents/access/document-access.module.js';
import { MockMailerService } from './mock-mailer.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsProcessor } from './notifications.processor.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.NOTIFICATIONS }), DocumentAccessModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsProcessor, MockMailerService],
})
export class NotificationsModule {}
