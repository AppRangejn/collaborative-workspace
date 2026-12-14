import type { Redis } from 'ioredis';

const READ_VERSIONED_CACHE = `
local version = redis.call('GET', KEYS[1]) or '0'
local value = redis.call('GET', ARGV[1] .. version)
return {version, value or false}
`;

const THROTTLE_INCREMENT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local block = tonumber(ARGV[3])
local blockTtl = redis.call('PTTL', blockKey)
if blockTtl > 0 then
  return {limit + 1, math.max(redis.call('PTTL', hitsKey), 0), 1, blockTtl}
end
local hits = redis.call('INCR', hitsKey)
if hits == 1 then redis.call('PEXPIRE', hitsKey, ttl) end
local hitsTtl = redis.call('PTTL', hitsKey)
if hits > limit and block > 0 then
  redis.call('SET', blockKey, 1, 'PX', block)
  return {hits, hitsTtl, 1, block}
end
return {hits, hitsTtl, 0, 0}
`;

export interface RedisCommands {
  readVersionedCache(
    versionKey: string,
    keyPrefix: string,
  ): Promise<[string, string | null]>;
  throttleIncrement(
    hitsKey: string,
    blockKey: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): Promise<[number, number, number, number]>;
}

export type CommandRedis = Redis & RedisCommands;

export function withCommands(redis: Redis): CommandRedis {
  if (!('readVersionedCache' in redis))
    redis.defineCommand('readVersionedCache', {
      numberOfKeys: 1,
      lua: READ_VERSIONED_CACHE,
    });
  if (!('throttleIncrement' in redis))
    redis.defineCommand('throttleIncrement', {
      numberOfKeys: 2,
      lua: THROTTLE_INCREMENT,
    });
  return redis as CommandRedis;
}

export async function readVersionedCache(
  redis: Redis,
  versionKey: string,
  keyPrefix: string,
): Promise<{ version: number; value: string | null }> {
  const [version, value] = await withCommands(redis).readVersionedCache(
    versionKey,
    keyPrefix,
  );
  return { version: Number(version), value };
}
