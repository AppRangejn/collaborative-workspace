import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Redis } from 'ioredis';
import { HttpClient } from './http-client.js';
import { freePort } from './ports.js';
import { startRevalidationMock, type RevalidationMock } from './revalidation-mock.js';

export interface TestStack {
  apiUrl: string;
  collabUrl: string;
  http: HttpClient;
  api: NestExpressApplication;
  collab: INestApplication;
  revalidation: RevalidationMock;
  close(): Promise<void>;
}

export async function startTestStack(): Promise<TestStack> {
  const revalidation = await startRevalidationMock();
  const [apiPort, collabPort] = await Promise.all([freePort(), freePort()]);
  process.env.APP_ENV = 'test';
  process.env.API_PORT = String(apiPort);
  process.env.COLLAB_PORT = String(collabPort);
  process.env.FRONTEND_URL = revalidation.url;
  process.env.FRONTEND_INTERNAL_URL = revalidation.url;

  const [{ AppModule }, { CollabAppModule }, { configureApiApp }, { REDIS_CLIENT }] = await Promise.all([
    import('../../../src/app.module.js'),
    import('../../../src/collab-app.module.js'),
    import('../../../src/bootstrap/configure-api-app.js'),
    import('../../../src/constants/index.js'),
  ]);

  const api = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bufferLogs: true });
  configureApiApp(api);
  await resetThrottling(api.get<Redis>(REDIS_CLIENT));
  await api.listen(apiPort, '127.0.0.1');

  const collab = await NestFactory.create(CollabAppModule, { bufferLogs: true });
  await collab.listen(collabPort, '127.0.0.1');

  const apiUrl = `http://127.0.0.1:${apiPort}`;
  return {
    apiUrl,
    collabUrl: `ws://127.0.0.1:${collabPort}/collab`,
    http: new HttpClient(`${apiUrl}/api/v1`),
    api,
    collab,
    revalidation,
    async close() {
      await collab.close();
      await api.close();
      await revalidation.close();
    },
  };
}

async function resetThrottling(redis: Redis): Promise<void> {
  const keys = await redis.keys('throttle:*');
  if (keys.length > 0) await redis.del(...keys);
}
