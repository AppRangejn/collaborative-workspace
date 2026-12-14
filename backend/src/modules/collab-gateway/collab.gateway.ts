import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { Redis } from 'ioredis';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { appConfig } from '../../config/index.js';
import { TokenBucket } from '../../common/utils/token-bucket.js';
import {
  COLLAB_HANDSHAKE_BURST,
  COLLAB_HANDSHAKES_PER_SECOND,
  COLLAB_MAX_CONNECTIONS_PER_USER,
  COLLAB_MAX_MESSAGE_BYTES,
  COLLAB_TICKET_CLOCK_SKEW_MS,
  COLLAB_USER_HANDSHAKE_BURST,
  COLLAB_USER_HANDSHAKES_PER_SECOND,
  COLLAB_WS_PATH,
  REDIS_CLIENT,
  usedCollabTicketKey,
} from '../../constants/index.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { AccessTokenService, type VerifiedCollabTicket } from '../auth/tokens/access-token.service.js';
import { DocumentAccessService } from '../documents/access/document-access.service.js';
import { CollabSessionService } from './collab-session.service.js';
import { CollabMetrics } from './collab.metrics.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEARTBEAT_MS = 30_000;

interface UpgradeTarget {
  documentId: string;
  ticket: string | null;
  shareToken: string | undefined;
}

function rejectUpgrade(socket: Duplex, status: number, message: string, headers = ''): void {
  socket.write(`HTTP/1.1 ${status} ${message}\r\n${headers}Connection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function parseUpgradeTarget(url: string | undefined): UpgradeTarget | null {
  const parsed = new URL(url ?? '/', 'http://collab.local');
  if (!parsed.pathname.startsWith(`${COLLAB_WS_PATH}/`)) return null;
  const documentId = decodeURIComponent(parsed.pathname.slice(COLLAB_WS_PATH.length + 1));
  if (!UUID.test(documentId)) return null;
  return {
    documentId,
    ticket: parsed.searchParams.get('ticket'),
    shareToken: parsed.searchParams.get('share') ?? undefined,
  };
}

@Injectable()
export class CollabGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(CollabGateway.name);
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: COLLAB_MAX_MESSAGE_BYTES });
  private readonly alive = new WeakMap<WebSocket, boolean>();
  private readonly handshakes = new TokenBucket(COLLAB_HANDSHAKES_PER_SECOND, COLLAB_HANDSHAKE_BURST);
  private readonly userHandshakes = new Map<string, TokenBucket>();
  private readonly userConnections = new Map<string, number>();
  private heartbeat: NodeJS.Timeout | null = null;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly tokens: AccessTokenService,
    private readonly access: DocumentAccessService,
    private readonly sessions: CollabSessionService,
    private readonly prisma: PrismaService,
    private readonly metrics: CollabMetrics,
    @Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.handleUpgrade(req, socket, head).catch((error: unknown) => {
        this.logger.error({ event: 'collab.upgrade_failed', error: String(error) });
        rejectUpgrade(socket, 500, 'Internal Server Error');
      });
    });
    this.heartbeat = setInterval(() => this.checkHeartbeats(), HEARTBEAT_MS);
  }

  onModuleDestroy(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.wss.close();
  }

  private async spendTicket(ticket: VerifiedCollabTicket): Promise<boolean> {
    const lifetimeMs = Math.max(ticket.ticketExpiresAt.getTime() - Date.now(), 0) + COLLAB_TICKET_CLOCK_SKEW_MS;
    const stored = await this.redis.set(usedCollabTicketKey(ticket.ticketId), '1', 'PX', lifetimeMs, 'NX');
    if (stored === 'OK') return true;
    this.metrics.ticketsReplayed.inc();
    this.logger.warn({ event: 'collab.ticket_replayed', userId: ticket.user.id });
    return false;
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const target = parseUpgradeTarget(req.url);
    if (!target) return rejectUpgrade(socket, 404, 'Not Found');

    const origin = req.headers.origin;
    if (origin && !this.config.corsOrigins.includes(origin)) return rejectUpgrade(socket, 403, 'Forbidden');

    const verified = target.ticket ? await this.tokens.verifyCollabTicket(target.ticket, target.documentId) : null;
    if (!verified || !(await this.spendTicket(verified))) return rejectUpgrade(socket, 401, 'Unauthorized');
    const { user, expiresAt: tokenExpiresAt } = verified;

    if (!this.takeUserHandshake(user.id)) {
      this.metrics.handshakesThrottled.inc();
      return rejectUpgrade(socket, 429, 'Too Many Requests', 'Retry-After: 1\r\n');
    }
    if ((this.userConnections.get(user.id) ?? 0) >= COLLAB_MAX_CONNECTIONS_PER_USER) {
      this.metrics.handshakesThrottled.inc();
      return rejectUpgrade(socket, 429, 'Too Many Requests', 'Retry-After: 5\r\n');
    }
    if (!this.handshakes.tryTake()) {
      this.metrics.handshakesThrottled.inc();
      return rejectUpgrade(socket, 503, 'Service Unavailable', `Retry-After: ${this.handshakes.retryAfterSeconds()}\r\n`);
    }

    const access = await this.access.resolve({
      userId: user.id,
      documentId: target.documentId,
      shareToken: target.shareToken,
    });
    if (!access?.permissions.canView) return rejectUpgrade(socket, 404, 'Not Found');
    const profile = await this.prisma.user.findUnique({ where: { id: user.id }, select: { name: true } });
    if (!profile) return rejectUpgrade(socket, 401, 'Unauthorized');

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      ws.binaryType = 'nodebuffer';
      this.alive.set(ws, true);
      ws.on('pong', () => this.alive.set(ws, true));
      this.trackConnection(user.id, ws);
      void this.sessions
        .join(target.documentId, access.workspaceId, {
          socket: ws,
          userId: user.id,
          displayName: profile.name,
          shareToken: target.shareToken,
          canEdit: access.permissions.canEdit,
          awarenessIds: new Set(),
          accessExpiresAt: access.linkExpiresAt,
          tokenExpiresAt,
        })
        .catch((error: unknown) => {
          this.logger.error({ event: 'collab.join_failed', documentId: target.documentId, error: String(error) });
          ws.close(1011, 'Unable to open document');
        });
    });
  }

  private takeUserHandshake(userId: string): boolean {
    let bucket = this.userHandshakes.get(userId);
    if (!bucket) {
      bucket = new TokenBucket(COLLAB_USER_HANDSHAKES_PER_SECOND, COLLAB_USER_HANDSHAKE_BURST);
      this.userHandshakes.set(userId, bucket);
    }
    return bucket.tryTake();
  }

  private trackConnection(userId: string, ws: WebSocket): void {
    this.userConnections.set(userId, (this.userConnections.get(userId) ?? 0) + 1);
    ws.once('close', () => {
      const left = (this.userConnections.get(userId) ?? 1) - 1;
      if (left > 0) this.userConnections.set(userId, left);
      else this.userConnections.delete(userId);
    });
  }

  private pruneHandshakeBuckets(): void {
    for (const [userId, bucket] of this.userHandshakes) {
      if (bucket.isFull()) this.userHandshakes.delete(userId);
    }
  }

  private checkHeartbeats(): void {
    this.pruneHandshakeBuckets();
    for (const ws of this.wss.clients) {
      if (this.alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      this.alive.set(ws, false);
      ws.ping();
    }
  }
}
