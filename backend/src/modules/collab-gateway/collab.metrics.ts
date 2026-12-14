import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram } from 'prom-client';
import { MetricsService } from '../../infrastructure/metrics/metrics.service.js';

@Injectable()
export class CollabMetrics {
  readonly sessions: Gauge;
  readonly connections: Gauge;
  readonly updatesApplied: Counter;
  readonly updatesRejected: Counter;
  readonly updatesPublished: Counter;
  readonly handshakesThrottled: Counter;
  readonly slowConsumersDropped: Counter;
  readonly ticketsReplayed: Counter;
  readonly flushes: Counter<'result'>;
  readonly flushDuration: Histogram;

  constructor(metrics: MetricsService) {
    const registers = [metrics.registry];
    this.sessions = new Gauge({ name: 'collab_sessions_active', help: 'Documents with a live collab session', registers });
    this.connections = new Gauge({ name: 'collab_connections_active', help: 'Open collab WebSocket connections', registers });
    this.updatesApplied = new Counter({ name: 'collab_updates_applied_total', help: 'CRDT updates applied from clients', registers });
    this.updatesRejected = new Counter({
      name: 'collab_updates_rejected_total',
      help: 'CRDT updates dropped because the connection is read-only',
      registers,
    });
    this.updatesPublished = new Counter({
      name: 'collab_updates_published_total',
      help: 'Merged CRDT updates published to other gateway instances',
      registers,
    });
    this.handshakesThrottled = new Counter({
      name: 'collab_handshakes_throttled_total',
      help: 'WebSocket handshakes rejected with 503 because of the per-instance rate limit',
      registers,
    });
    this.slowConsumersDropped = new Counter({
      name: 'collab_slow_consumers_dropped_total',
      help: 'Connections dropped because they did not read outgoing messages fast enough',
      registers,
    });
    this.ticketsReplayed = new Counter({
      name: 'collab_tickets_replayed_total',
      help: 'WebSocket handshakes rejected because their collab ticket had already been used',
      registers,
    });
    this.flushes = new Counter({
      name: 'collab_flushes_total',
      help: 'Persistence flushes of Y.Doc updates',
      labelNames: ['result'],
      registers,
    });
    this.flushDuration = new Histogram({
      name: 'collab_flush_duration_seconds',
      help: 'Duration of a persistence flush',
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
      registers,
    });
  }
}
