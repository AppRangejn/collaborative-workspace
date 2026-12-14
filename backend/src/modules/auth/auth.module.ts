import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { LoginAttemptsService } from './login-attempts.service.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { AccessTokenModule } from './tokens/access-token.module.js';

@Module({
  imports: [AccessTokenModule],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenService, LoginAttemptsService],
})
export class AuthModule {}
