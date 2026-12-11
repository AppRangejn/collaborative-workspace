import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import {
  COLLAB_CHANNEL,
  COLLAB_FLUSH_TIMEOUT_MS,
  COLLAB_LIVE_TTL_SECONDS,
  collabLiveKey,
  REDIS_CLIENT,
  REDIS_SUBSCRIBER,
} from '../../../constants/index.js';
import type { CollabEvent, CollabEventOf, CollabEventType } from './collab-events.js';

type Listener<T extends CollabEventType> = (event: CollabEventOf<T>) => void | Promise<void>;

@Injectable()
export class CollabBusService implements OnModuleInit, OnModuleDestroy {
  readonly instanceId = randomUUID();
  private readonly logger = new Logger(CollabBusService.name);
  private readonly listeners = new Map<CollabEventType, Set<Listener<CollabEventType>>>();
  private readonly pendingFlushes = new Map<string, () => void>();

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
      this.pendingFlushes.get(event.requestId)?.();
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

  async requestFlush(documentId: string): Promise<boolean> {
    const expected = await this.liveInstances(documentId);
    if (expected === 0) return true;
    const requestId = randomUUID();
    const done = new Promise<boolean>((resolve) => {
      let remaining = expected;
      const timer = setTimeout(() => {
        this.pendingFlushes.delete(requestId);
        resolve(false);
      }, COLLAB_FLUSH_TIMEOUT_MS);
      this.pendingFlushes.set(requestId, () => {
        remaining -= 1;
        if (remaining > 0) return;
        clearTimeout(timer);
        this.pendingFlushes.delete(requestId);
        resolve(true);
      });
    });
    await this.publish({ type: 'flush-request', documentId, requestId });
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
