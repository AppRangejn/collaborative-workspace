import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import {
  COLLAB_CHANNEL,
  COLLAB_FLUSH_TIMEOUT_MS,
  COLLAB_LIVE_TTL_SECONDS,
  COLLAB_RESTORE_LOCK_MS,
  collabLiveKey,
  collabRestoreLockKey,
  REDIS_CLIENT,
  REDIS_SUBSCRIBER,
} from '../../../constants/index.js';
import type { CollabEvent, CollabEventOf, CollabEventType } from './collab-events.js';

type Listener<T extends CollabEventType> = (event: CollabEventOf<T>) => void | Promise<void>;

export type FlushOutcome = 'flushed' | 'failed' | 'timeout';

@Injectable()
export class CollabBusService implements OnModuleInit, OnModuleDestroy {
  readonly instanceId = randomUUID();
  private readonly logger = new Logger(CollabBusService.name);
  private readonly listeners = new Map<CollabEventType, Set<Listener<CollabEventType>>>();
  private readonly pendingFlushes = new Map<string, (ok: boolean) => void>();

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    this.subscriber.on('message', (channel: string, raw: string) => {
      if (channel === COLLAB_CHANNEL) this.dispatch(raw);
    });
    await this.subscriber.subscribe(COLLAB_CHANNEL);
    this.on('flush-done', (event) => {
      this.pendingFlushes.get(event.requestId)?.(event.ok);
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.subscriber.unsubscribe(COLLAB_CHANNEL).catch(() => undefined);
  }

  on<T extends CollabEventType>(type: T, listener: Listener<T>): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener as unknown as Listener<CollabEventType>);
    this.listeners.set(type, set);
  }

  async publish(event: CollabEvent): Promise<void> {
    await this.redis.publish(COLLAB_CHANNEL, JSON.stringify(event));
  }

  async liveInstances(documentId: string): Promise<number> {
    return this.redis.scard(collabLiveKey(documentId));
  }

  async markLive(documentId: string, live: boolean): Promise<void> {
    const key = collabLiveKey(documentId);
    if (live) {
      await this.redis.multi().sadd(key, this.instanceId).expire(key, COLLAB_LIVE_TTL_SECONDS).exec();
    } else {
      await this.redis.srem(key, this.instanceId);
    }
  }

  /** Takes the per-document editing lock for a version restore; returns the owner token, or null if already held. */
  async acquireRestoreLock(documentId: string): Promise<string | null> {
    const token = randomUUID();
    const result = await this.redis.set(collabRestoreLockKey(documentId), token, 'PX', COLLAB_RESTORE_LOCK_MS, 'NX');
    return result === 'OK' ? token : null;
  }

  /** Releases the lock only if it is still ours (it may have expired and been taken by another restore). */
  async releaseRestoreLock(documentId: string, token: string): Promise<void> {
    await this.redis.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      1,
      collabRestoreLockKey(documentId),
      token,
    );
  }

  async isRestoreLocked(documentId: string): Promise<boolean> {
    return (await this.redis.exists(collabRestoreLockKey(documentId))) === 1;
  }

  async requestFlush(documentId: string, options: { reason?: 'restore' } = {}): Promise<FlushOutcome> {
    const expected = await this.liveInstances(documentId);
    if (expected === 0) return 'flushed';
    const requestId = randomUUID();
    const done = new Promise<FlushOutcome>((resolve) => {
      let remaining = expected;
      let failed = false;
      const finish = (outcome: FlushOutcome) => {
        clearTimeout(timer);
        this.pendingFlushes.delete(requestId);
        resolve(outcome);
      };
      const timer = setTimeout(() => finish(failed ? 'failed' : 'timeout'), COLLAB_FLUSH_TIMEOUT_MS);
      this.pendingFlushes.set(requestId, (ok) => {
        failed ||= !ok;
        remaining -= 1;
        if (remaining <= 0) finish(failed ? 'failed' : 'flushed');
      });
    });
    await this.publish({ type: 'flush-request', documentId, requestId, ...(options.reason && { reason: options.reason }) });
    return done;
  }

  private dispatch(raw: string): void {
    let event: CollabEvent;
    try {
      event = JSON.parse(raw) as CollabEvent;
    } catch {
      this.logger.warn('Dropped malformed collab event');
      return;
    }
    for (const listener of this.listeners.get(event.type) ?? []) {
      Promise.resolve(listener(event)).catch((error: unknown) =>
        this.logger.error({ event: 'collab.bus_listener_failed', type: event.type, error: String(error) }),
      );
    }
  }
}
