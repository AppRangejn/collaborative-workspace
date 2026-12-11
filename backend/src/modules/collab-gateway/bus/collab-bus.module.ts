import { Module } from '@nestjs/common';
import { CollabBusService } from './collab-bus.service.js';

@Module({
  providers: [CollabBusService],
  exports: [CollabBusService],
})
export class CollabBusModule {}
