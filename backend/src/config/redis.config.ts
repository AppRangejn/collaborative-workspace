import { registerAs } from '@nestjs/config';

export const redisConfig = registerAs('redis', () => ({
  url: process.env.REDIS_URL as string,
  cacheUrl: process.env.REDIS_CACHE_URL || (process.env.REDIS_URL as string),
}));
