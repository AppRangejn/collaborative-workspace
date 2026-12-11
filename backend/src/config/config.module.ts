import { Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { envFilePath, resolveAppEnv } from './app-env.js';
import { appConfig } from './app.config.js';
import { authConfig } from './auth.config.js';
import { billingConfig } from './billing.config.js';
import { collabConfig } from './collab.config.js';
import { databaseConfig } from './database.config.js';
import { validateEnv } from './env.validation.js';
import { frontendConfig } from './frontend.config.js';
import { redisConfig } from './redis.config.js';
import { storageConfig } from './storage.config.js';

@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: envFilePath(resolveAppEnv(process.env.APP_ENV)),
      validate: validateEnv,
      load: [
        appConfig,
        authConfig,
        billingConfig,
        collabConfig,
        databaseConfig,
        frontendConfig,
        redisConfig,
        storageConfig,
      ],
    }),
  ],
})
export class ConfigModule {}
