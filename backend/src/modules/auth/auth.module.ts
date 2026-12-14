import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../../constants/index.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { LoginAttemptsService } from './login-attempts.service.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { RefreshTokensCleanupProcessor, RefreshTokensCleanupService } from './refresh-tokens-cleanup.processor.js';
import { AccessTokenModule } from './tokens/access-token.module.js';

@Module({
  imports: [AccessTokenModule, BullModule.registerQueue({ name: QUEUES.AUTH_CLEANUP })],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenService, LoginAttemptsService, RefreshTokensCleanupService, RefreshTokensCleanupProcessor],
})
export class AuthModule {}
