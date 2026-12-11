import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { AccessTokenModule } from './tokens/access-token.module.js';

@Module({
  imports: [AccessTokenModule],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenService, { provide: APP_GUARD, useClass: JwtAuthGuard }],
})
export class AuthModule {}
