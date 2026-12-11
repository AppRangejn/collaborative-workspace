import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApiApp } from './bootstrap/configure-api-app.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, rawBody: true });
const config = configureApiApp(app);
await app.listen(config.apiPort);
