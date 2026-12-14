import type { Redis } from 'ioredis';
import { CACHE_FILL } from '../../constants/index.js';
import { readVersionedCache } from './redis-commands.js';

export interface VersionedCacheKeys {
  versionKey: string;
  prefix: string;
  ttlSeconds: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function readThroughVersionedCache<T>(redis: Redis, keys: VersionedCacheKeys, load: () => Promise<T>): Promise<T> {
  const { version, value } = await readVersionedCache(redis, keys.versionKey, keys.prefix);
  if (value) return JSON.parse(value) as T;
  const key = `${keys.prefix}${version}`;
  const lockKey = `${key}${CACHE_FILL.LOCK_SUFFIX}`;
  const owner = (await redis.set(lockKey, '1', 'PX', CACHE_FILL.LOCK_MS, 'NX')) === 'OK';
  if (!owner) {
    const deadline = Date.now() + CACHE_FILL.WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(CACHE_FILL.POLL_MS);
      const [filled, locked] = await redis.mget(key, lockKey);
      if (filled) return JSON.parse(filled) as T;
      if (!locked) break;
    }
  }
  try {
    const result = await load();
    await redis.set(key, JSON.stringify(result), 'EX', keys.ttlSeconds);
    return result;
  } finally {
    if (owner) await redis.del(lockKey);
  }
}
