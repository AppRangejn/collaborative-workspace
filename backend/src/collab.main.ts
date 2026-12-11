import type { ConfigType } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { Logger } from 'nestjs-pino';
import { CollabAppModule } from './collab-app.module.js';
import { appConfig } from './config/index.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(CollabAppModule, { bufferLogs: true });
  const config = app.get<ConfigType<typeof appConfig>>(appConfig.KEY);

  app.useLogger(app.get(Logger));
  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableShutdownHooks();

  await app.listen(config.collabPort);
}

await bootstrap();
