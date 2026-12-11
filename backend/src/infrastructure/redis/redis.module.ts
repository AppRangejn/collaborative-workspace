import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { redisConfig } from '../../config/index.js';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../../constants/index.js';

const createRedis = (config: ConfigType<typeof redisConfig>): Redis =>
  new Redis(config.url, { maxRetriesPerRequest: null, lazyConnect: false });

@Global()
@Module({
  providers: [
    { provide: REDIS_CLIENT, inject: [redisConfig.KEY], useFactory: createRedis },
    { provide: REDIS_SUBSCRIBER, inject: [redisConfig.KEY], useFactory: createRedis },
  ],
  exports: [REDIS_CLIENT, REDIS_SUBSCRIBER],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.redis.quit(), this.subscriber.quit()]);
  }
}
