import { Module, type ExecutionContext } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ThrottlerModule as NestThrottlerModule } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { frontendConfig } from '../../config/index.js';
import { REDIS_CLIENT, THROTTLE } from '../../constants/index.js';
import { skipThrottleForInternalCaller } from './internal-caller.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { trackByUser } from './throttle-trackers.js';

@Module({
  imports: [
    NestThrottlerModule.forRootAsync({
      inject: [REDIS_CLIENT, frontendConfig.KEY],
      useFactory: (redis: Redis, frontend: ConfigType<typeof frontendConfig>) => ({
        throttlers: [{ name: 'default', ...THROTTLE.DEFAULT }],
        getTracker: trackByUser,
        skipIf: (context: ExecutionContext) => skipThrottleForInternalCaller(context, frontend.internalApiSecret),
        storage: new RedisThrottlerStorage(redis),
      }),
    }),
  ],
})
export class ThrottlerModule {}
