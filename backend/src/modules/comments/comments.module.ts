import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { DocumentAccessModule } from '../documents/access/document-access.module.js';
import { CommentsController } from './comments.controller.js';
import { CommentsService } from './comments.service.js';

@Module({
  imports: [
    DocumentAccessModule,
    BullModule.registerQueue({ name: QUEUES.NOTIFICATIONS }),
  ],
  controllers: [CommentsController],
  providers: [CommentsService],
})
export class CommentsModule {}
