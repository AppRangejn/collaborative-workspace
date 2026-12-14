import { Module } from '@nestjs/common';
import { ThrottlerModule as NestThrottlerModule } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { REDIS_CLIENT, THROTTLE } from '../../constants/index.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { trackByUser } from './throttle-trackers.js';

@Module({
  imports: [
    NestThrottlerModule.forRootAsync({
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis) => ({
        throttlers: [{ name: 'default', ...THROTTLE.DEFAULT }],
        getTracker: trackByUser,
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
  ],
})
export class ThrottlerModule {}
