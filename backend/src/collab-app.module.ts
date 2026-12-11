import { Module } from '@nestjs/common';
import { CoreModule } from './infrastructure/core.module.js';
import { CollabGatewayModule } from './modules/collab-gateway/collab-gateway.module.js';

@Module({
  imports: [CoreModule, CollabGatewayModule],
})
export class CollabAppModule {}
