import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Redis } from 'ioredis';
import { redisConfig } from '../../config/index.js';
import { REDIS_CACHE, REDIS_CLIENT, REDIS_SUBSCRIBER } from '../../constants/index.js';

const connect = (url: string): Redis => new Redis(url, { maxRetriesPerRequest: null, lazyConnect: false });

export const createCacheRedis = (config: ConfigType<typeof redisConfig>, client: Redis, open = connect): Redis =>
  config.cacheUrl === config.url ? client : open(config.cacheUrl);

@Global()
@Module({
  providers: [
    { provide: REDIS_CLIENT, inject: [redisConfig.KEY], useFactory: (config: ConfigType<typeof redisConfig>) => connect(config.url) },
    { provide: REDIS_SUBSCRIBER, inject: [redisConfig.KEY], useFactory: (config: ConfigType<typeof redisConfig>) => connect(config.url) },
    { provide: REDIS_CACHE, inject: [redisConfig.KEY, REDIS_CLIENT], useFactory: createCacheRedis },
  ],
  exports: [REDIS_CLIENT, REDIS_SUBSCRIBER, REDIS_CACHE],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    @Inject(REDIS_CACHE) private readonly cache: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    const clients = new Set([this.redis, this.subscriber, this.cache]);
    await Promise.allSettled([...clients].map((client) => client.quit()));
  }
}
