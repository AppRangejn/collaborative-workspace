import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { WebSocket } from 'ws';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { collabConfig } from '../../config/index.js';
import { ConcurrencyLimiter } from '../../common/utils/concurrency-limiter.js';
import { TokenBucket } from '../../common/utils/token-bucket.js';
import { sha256Hex } from '../../common/utils/crypto.util.js';
import {
  COLLAB_INBOUND_BYTES_BURST,
  COLLAB_INBOUND_BYTES_PER_SECOND,
  COLLAB_INBOUND_MESSAGE_BURST,
  COLLAB_INBOUND_MESSAGES_PER_SECOND,
  COLLAB_MAX_BUFFERED_BYTES,
  COLLAB_MAX_DOCUMENT_BYTES,
  COLLAB_PERSIST_MAX_WAIT_MS,
  COLLAB_PUBLISH_BATCH_MS,
  COLLAB_REMOTE_CONFIRM_MS,
  COLLAB_RESTORE_LOCK_MS,
  COLLAB_SESSION_IDLE_MS,
  WS_CLOSE,
} from '../../constants/index.js';
import { SnapshotReason } from '../../generated/prisma/enums.js';
import { DocumentAccessService } from '../documents/access/document-access.service.js';
import type { DocumentPermissions } from '../documents/access/permissions.js';
import { sanitizeAwarenessUpdate } from './awareness-guard.js';
import { CollabBusService } from './bus/collab-bus.service.js';
import type { CollabEventOf } from './bus/collab-events.js';
import { CollabMetrics } from './collab.metrics.js';
import { ContentChangeNotifier } from './persistence/content-change.notifier.js';
import { CrdtStoreService } from './persistence/crdt-store.service.js';
import { DocumentVersionsService } from './persistence/document-versions.service.js';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_QUERY_AWARENESS = 3;
const REMOTE_ORIGIN = 'remote';
const OPEN = 1;
const MAX_TIMER_MS = 2_147_483_647;
const EXPIRY_GRACE_MS = 50;
const CLOSE_FLUSH_ATTEMPTS = 3;

export interface CollabConnection {
  socket: WebSocket;
  userId: string;
  displayName: string;
  shareToken?: string;
  canEdit: boolean;
  awarenessIds: Set<number>;
  accessExpiresAt?: Date | null;
  accessTimer?: NodeJS.Timeout | null;
  tokenExpiresAt?: Date | null;
  tokenTimer?: NodeJS.Timeout | null;
  inbound?: { messages: TokenBucket; bytes: TokenBucket };
}

/** One open document on this gateway instance, shared by all of its local connections. */
interface Session {
  documentId: string;
  workspaceId: string;
  /** In-memory CRDT state; the database log (`document_updates`) is the durable copy. */
  doc: Y.Doc;
  /** Cheap running estimate of the encoded document size, re-measured exactly only near the limit. */
  approxBytes: number;
  awareness: awarenessProtocol.Awareness;
  connections: Map<WebSocket, CollabConnection>;
  /** Which connection owns each awareness client id, so a client can neither spoof nor remove other cursors. */
  awarenessOwners: Map<number, CollabConnection>;
  /** Local edits already published to other instances and waiting for the next flush to the database. */
  pending: Uint8Array[];
  /** Local edits not yet published: batched for COLLAB_PUBLISH_BATCH_MS into one bus message. */
  outgoing: Uint8Array[];
  publishTimer: NodeJS.Timeout | null;
  /**
   * "Remote pending": edits received from another instance over the bus that the other instance has not yet
   * confirmed as persisted (`updates-persisted`), keyed by the SHA-256 of the update. If that instance dies before
   * its flush, the edit would exist only in memory here; after COLLAB_REMOTE_CONFIRM_MS we persist it ourselves.
   * Appending is idempotent (unique update hash), so both instances persisting the same update is harmless.
   */
  remotePending: Map<string, { update: Uint8Array; receivedAt: number }>;
  remoteTimer: NodeJS.Timeout | null;
  pendingEditorId: string | null;
  /** When the oldest unsaved local edit arrived: caps the debounce at COLLAB_PERSIST_MAX_WAIT_MS under constant typing. */
  firstPendingAt: number | null;
  flushTimer: NodeJS.Timeout | null;
  idleTimer: NodeJS.Timeout | null;
  /** Tail of the flush chain: flushes of one session run strictly one after another. */
  flushing: Promise<void>;
  /** True while an append is in flight; a sync answer sent meanwhile cannot claim its content is stored. */
  saving: boolean;
  lastSnapshotAt: number;
  /** Epoch ms until which a version restore holds the document: no connections are accepted meanwhile. */
  restoringUntil: number;
  closed: boolean;
  closeCode: number;
  closeReason: string;
}

/**
 * Real-time editing sessions of the collab gateway.
 *
 * Every instance keeps its own Y.Doc per open document and exchanges edits with other instances over Redis
 * pub/sub (`CollabBusService`). Edits are persisted by appending them to `document_updates` (debounced flush); the
 * title/text projection, search, tree and public pages are derived later by background jobs.
 *
 * Limits that protect the process: per-connection token buckets for inbound messages and bytes (also while the
 * session is loading), a maximum document size (COLLAB_MAX_DOCUMENT_BYTES), a maximum send buffer per socket
 * (slow consumers are dropped instead of growing memory) and a global cap on concurrent flushes (`flushLimiter`)
 * so a burst of documents cannot exhaust the database pool.
 */
@Injectable()
export class CollabSessionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CollabSessionService.name);
  private readonly sessions = new Map<string, Session>();
  private readonly loading = new Map<string, Promise<Session>>();
  private readonly closing = new Map<string, Promise<void>>();
  private readonly flushLimiter: ConcurrencyLimiter;

  constructor(
    private readonly store: CrdtStoreService,
    private readonly versions: DocumentVersionsService,
    private readonly notifier: ContentChangeNotifier,
    private readonly access: DocumentAccessService,
    private readonly bus: CollabBusService,
    private readonly metrics: CollabMetrics,
    @Inject(collabConfig.KEY) private readonly config: ConfigType<typeof collabConfig>,
  ) {
    this.flushLimiter = new ConcurrencyLimiter(config.flushConcurrency);
  }

  onModuleInit(): void {
    this.bus.on('document-update', (event) => this.onRemoteUpdate(event));
    this.bus.on('updates-persisted', (event) => this.onRemotePersisted(event));
    this.bus.on('flush-request', (event) => this.onFlushRequest(event));
    this.bus.on('documents-deleted', (event) => this.onDocumentsDeleted(event));
    this.bus.on('access-changed', (event) => this.onAccessChanged(event));
    this.bus.on('sync-request', (event) => this.onSyncRequest(event));
    this.bus.on('restore-finished', (event) => this.onRestoreFinished(event));
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.sessions.values()].map((session) => this.closeSession(session, 1001, 'Server shutdown')));
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  async join(documentId: string, workspaceId: string, connection: CollabConnection): Promise<void> {
    // Messages that arrive while the document is loading are buffered and replayed after the handshake, within the
    // same burst limits as later traffic: a client cannot queue unlimited data before the rate limiter is attached.
    const early: Uint8Array[] = [];
    let earlyBytes = 0;
    const bufferEarly = (data: Buffer): void => {
      earlyBytes += data.byteLength;
      if (early.length >= COLLAB_INBOUND_MESSAGE_BURST || earlyBytes > COLLAB_INBOUND_BYTES_BURST) {
        connection.socket.off('message', bufferEarly);
        early.length = 0;
        this.logger.warn({ event: 'collab.inbound_rate_limited', documentId, userId: connection.userId, phase: 'loading' });
        connection.socket.close(WS_CLOSE.RATE_LIMITED, 'Too many messages');
        return;
      }
      early.push(new Uint8Array(data));
    };
    connection.socket.on('message', bufferEarly);
    let session: Session;
    let restoreLocked: boolean;
    try {
      session = await this.getOrLoad(documentId, workspaceId);
      // The Redis lock covers instances that had no session when the restore started. The in-memory flag (checked
      // below, after this await) covers a restore flush-request that arrived while we were waiting here. Everything
      // after this point runs synchronously, so a later flush-request finds the connection and closes it.
      restoreLocked = await this.bus.isRestoreLocked(documentId);
    } finally {
      connection.socket.off('message', bufferEarly);
    }

    if (session.closed) {
      connection.socket.close(session.closeCode, session.closeReason);
      return;
    }
    if (restoreLocked || session.restoringUntil > Date.now()) {
      connection.socket.close(WS_CLOSE.RESTORING, 'A version is being restored');
      // `getOrLoad` may have just created this session for the refused join: with no connection, `leave` never runs
      // for it, so arm the idle close here or the Y.Doc and its live marker would stay until the process exits.
      if (session.connections.size === 0 && !session.idleTimer) this.scheduleIdleClose(session);
      return;
    }
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    connection.inbound ??= {
      messages: new TokenBucket(COLLAB_INBOUND_MESSAGES_PER_SECOND, COLLAB_INBOUND_MESSAGE_BURST),
      bytes: new TokenBucket(COLLAB_INBOUND_BYTES_PER_SECOND, COLLAB_INBOUND_BYTES_BURST),
    };
    session.connections.set(connection.socket, connection);
    this.metrics.connections.inc();

    connection.socket.on('message', (data: Buffer) => this.onMessage(session, connection, new Uint8Array(data)));
    connection.socket.on('close', () => this.leave(session, connection));
    if (connection.socket.readyState !== connection.socket.OPEN) {
      this.leave(session, connection);
      return;
    }
    this.scheduleAccessCheck(session, connection, connection.accessExpiresAt ?? null);
    this.scheduleTokenExpiry(session, connection);

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, session.doc);
    this.send(connection, encoding.toUint8Array(encoder));

    const states = session.awareness.getStates();
    if (states.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(session.awareness, [...states.keys()]),
      );
      this.send(connection, encoding.toUint8Array(awarenessEncoder));
    }

    for (const message of early) this.onMessage(session, connection, message);
  }

  async flush(documentId: string): Promise<boolean> {
    const session = this.sessions.get(documentId);
    return session ? this.flushSession(session) : true;
  }

  private async getOrLoad(documentId: string, workspaceId: string): Promise<Session> {
    await this.closing.get(documentId);
    const existing = this.sessions.get(documentId);
    if (existing && !existing.closed) return existing;
    const inflight = this.loading.get(documentId);
    if (inflight) return inflight;

    const promise = this.load(documentId, workspaceId).finally(() => this.loading.delete(documentId));
    this.loading.set(documentId, promise);
    return promise;
  }

  private async load(documentId: string, workspaceId: string): Promise<Session> {
    const { doc, pendingUpdates } = await this.store.load(documentId);
    const lastSnapshotAt = (await this.versions.lastSnapshotAt(documentId))?.getTime() ?? 0;
    const awareness = new awarenessProtocol.Awareness(doc);
    awareness.setLocalState(null);

    const session: Session = {
      documentId,
      workspaceId,
      doc,
      approxBytes: Y.encodeStateAsUpdate(doc).byteLength,
      awareness,
      connections: new Map(),
      awarenessOwners: new Map(),
      pending: [],
      outgoing: [],
      publishTimer: null,
      remotePending: new Map(),
      remoteTimer: null,
      pendingEditorId: null,
      firstPendingAt: null,
      flushTimer: null,
      idleTimer: null,
      flushing: Promise.resolve(),
      saving: false,
      lastSnapshotAt,
      restoringUntil: 0,
      closed: false,
      closeCode: 1000,
      closeReason: '',
    };

    doc.on('update', (update: Uint8Array, origin: unknown) => this.onDocUpdate(session, update, origin));
    awareness.on('update', (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) =>
      this.onAwarenessUpdate(session, changes, origin),
    );

    this.sessions.set(documentId, session);
    this.metrics.sessions.set(this.sessions.size);
    await this.bus.markLive(documentId, true);
    // "Sync request": instances that already have this document open may hold edits that are not in the database yet
    // (still debounced). We broadcast our state vector; each of them answers with whatever we are missing
    // (`onSyncRequest`), so a new session never starts from a state older than what other users already see.
    await this.bus.publish({
      type: 'sync-request',
      documentId,
      stateVector: Buffer.from(Y.encodeStateVector(doc)).toString('base64'),
      origin: this.bus.instanceId,
    });
    this.logger.log({ event: 'collab.session_opened', documentId, replayedUpdates: pendingUpdates });
    return session;
  }

  private onMessage(session: Session, connection: CollabConnection, data: Uint8Array): void {
    // Limit: messages per second and bytes per second, with bursts; exceeding either closes the socket.
    if (connection.inbound && !(connection.inbound.messages.tryTake() && connection.inbound.bytes.tryTake(data.byteLength))) {
      this.logger.warn({ event: 'collab.inbound_rate_limited', documentId: session.documentId, userId: connection.userId });
      connection.socket.close(WS_CLOSE.RATE_LIMITED, 'Too many messages');
      return;
    }
    try {
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        this.onSyncMessage(session, connection, decoder);
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = sanitizeAwarenessUpdate(decoding.readVarUint8Array(decoder), connection, session.awarenessOwners);
        if (update) awarenessProtocol.applyAwarenessUpdate(session.awareness, update, connection);
      } else if (messageType === MESSAGE_QUERY_AWARENESS) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(session.awareness, [...session.awareness.getStates().keys()]),
        );
        this.send(connection, encoding.toUint8Array(encoder));
      }
    } catch (error) {
      this.logger.warn({ event: 'collab.message_rejected', documentId: session.documentId, error: String(error) });
      connection.socket.close(1003, 'Malformed message');
    }
  }

  private onSyncMessage(session: Session, connection: CollabConnection, decoder: decoding.Decoder): void {
    const syncType = decoding.readVarUint(decoder);

    if (syncType === syncProtocol.messageYjsSyncStep1) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncStep1(decoder, encoder, session.doc);
      this.send(connection, encoding.toUint8Array(encoder));
      return;
    }

    if (syncType === syncProtocol.messageYjsSyncStep2 || syncType === syncProtocol.messageYjsUpdate) {
      const update = decoding.readVarUint8Array(decoder);
      // Read-only connections still complete the handshake, but their updates are dropped, never applied.
      if (!connection.canEdit) {
        this.metrics.updatesRejected.inc();
        return;
      }
      if (!this.fitsDocumentLimit(session, update.byteLength)) {
        this.metrics.updatesRejected.inc();
        this.logger.warn({ event: 'collab.document_too_large', documentId: session.documentId, userId: connection.userId });
        connection.socket.close(WS_CLOSE.DOCUMENT_TOO_LARGE, 'Document is too large');
        return;
      }
      Y.applyUpdate(session.doc, update, connection);
      session.approxBytes += update.byteLength;
      this.metrics.updatesApplied.inc();
    }
  }

  /**
   * Limit: the document may not grow past COLLAB_MAX_DOCUMENT_BYTES. The running estimate only over-counts
   * (deleted content still adds bytes), so when it crosses the limit the real size is measured once before refusing.
   */
  private fitsDocumentLimit(session: Session, incoming: number): boolean {
    if (session.approxBytes + incoming <= COLLAB_MAX_DOCUMENT_BYTES) return true;
    session.approxBytes = Y.encodeStateAsUpdate(session.doc).byteLength;
    return session.approxBytes + incoming <= COLLAB_MAX_DOCUMENT_BYTES;
  }

  private onDocUpdate(session: Session, update: Uint8Array, origin: unknown): void {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const message = encoding.toUint8Array(encoder);
    for (const connection of session.connections.values()) {
      if (connection !== origin) this.send(connection, message);
    }

    // Edits from other instances are persisted by the instance that received them (see `remotePending` for the
    // fallback), so only local edits are queued for publishing and flushing here.
    if (origin === REMOTE_ORIGIN) return;

    const editor = origin && typeof origin === 'object' && 'userId' in origin ? (origin as CollabConnection).userId : null;
    session.outgoing.push(update);
    session.pendingEditorId = editor ?? session.pendingEditorId;
    session.firstPendingAt ??= Date.now();
    session.publishTimer ??= setTimeout(() => this.publishOutgoing(session), COLLAB_PUBLISH_BATCH_MS);
    this.scheduleFlush(session);
  }

  /** Publishes batched local edits to other instances and moves them to `pending` for the next flush. */
  private publishOutgoing(session: Session): void {
    if (session.publishTimer) {
      clearTimeout(session.publishTimer);
      session.publishTimer = null;
    }
    if (session.outgoing.length === 0) return;
    const update = session.outgoing.length === 1 ? session.outgoing[0]! : Y.mergeUpdates(session.outgoing);
    session.outgoing = [];
    session.pending.push(update);
    this.metrics.updatesPublished.inc();
    void this.bus
      .publish({
        type: 'document-update',
        documentId: session.documentId,
        update: Buffer.from(update).toString('base64'),
        origin: this.bus.instanceId,
      })
      .catch((error: unknown) => this.logger.warn({ event: 'collab.bus_publish_failed', error: String(error) }));
  }

  private onAwarenessUpdate(
    session: Session,
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void {
    const connection = origin && typeof origin === 'object' && 'awarenessIds' in origin ? (origin as CollabConnection) : null;
    if (connection) {
      for (const id of added) {
        connection.awarenessIds.add(id);
        session.awarenessOwners.set(id, connection);
      }
      for (const id of removed) {
        connection.awarenessIds.delete(id);
        session.awarenessOwners.delete(id);
      }
    }
    const changed = [...added, ...updated, ...removed];
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(session.awareness, changed));
    const message = encoding.toUint8Array(encoder);
    for (const target of session.connections.values()) {
      if (target !== connection) this.send(target, message);
    }
  }

  /** Debounces flushes while typing, but never delays the oldest unsaved edit by more than COLLAB_PERSIST_MAX_WAIT_MS. */
  private scheduleFlush(session: Session): void {
    if (session.flushTimer) clearTimeout(session.flushTimer);
    const waited = Date.now() - (session.firstPendingAt ?? Date.now());
    const delay = waited >= COLLAB_PERSIST_MAX_WAIT_MS ? 0 : this.config.persistDebounceMs;
    session.flushTimer = setTimeout(() => void this.flushSession(session), delay);
  }

  private flushSession(session: Session, includeAllRemote = false): Promise<boolean> {
    const result = session.flushing.then(() => this.persistPending(session, includeAllRemote));
    session.flushing = result.then(() => undefined);
    return result;
  }

  /**
   * One flush: appends local pending edits, plus remote edits whose owner did not confirm them in time, as a single
   * merged update. On failure everything is put back and retried later; on success other instances are told which
   * update hashes are now stored, so they can drop them from their own `remotePending`.
   */
  private async persistPending(session: Session, includeAllRemote: boolean): Promise<boolean> {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = null;
    }
    this.publishOutgoing(session);
    const unconfirmed = this.unconfirmedRemote(session, includeAllRemote);
    if (session.pending.length === 0 && unconfirmed.length === 0) {
      this.scheduleRemoteCheck(session);
      return true;
    }

    const updates = session.pending;
    const editorId = session.pendingEditorId;
    session.pending = [];
    session.pendingEditorId = null;
    session.firstPendingAt = null;

    const end = this.metrics.flushDuration.startTimer();
    session.saving = true;
    try {
      await this.flushLimiter.run(() =>
        this.store.append(
          session.documentId,
          Y.mergeUpdates([...updates, ...unconfirmed.map(([, entry]) => entry.update)]),
          editorId,
        ),
      );
      this.metrics.flushes.inc({ result: 'ok' });
    } catch (error) {
      session.pending = [...updates, ...session.pending];
      session.pendingEditorId ??= editorId;
      session.firstPendingAt ??= Date.now();
      this.metrics.flushes.inc({ result: 'error' });
      this.logger.error({ event: 'collab.flush_failed', documentId: session.documentId, error: String(error) });
      if (!session.closed) session.flushTimer = setTimeout(() => void this.flushSession(session), this.config.persistDebounceMs * 2);
      return false;
    } finally {
      session.saving = false;
      end();
    }

    for (const [hash] of unconfirmed) session.remotePending.delete(hash);
    if (unconfirmed.length > 0) {
      this.logger.warn({ event: 'collab.remote_updates_persisted', documentId: session.documentId, updates: unconfirmed.length });
    }
    this.scheduleRemoteCheck(session);
    void this.bus
      .publish({
        type: 'updates-persisted',
        documentId: session.documentId,
        hashes: [...updates.map((update) => sha256Hex(update)), ...unconfirmed.map(([hash]) => hash)],
        origin: this.bus.instanceId,
      })
      .catch((error: unknown) => this.logger.warn({ event: 'collab.bus_publish_failed', error: String(error) }));
    void this.bus.markLive(session.documentId, true).catch(() => undefined);

    try {
      // Title/text/blocks, search, tree and public pages are derived in a debounced background job. Enqueued even
      // for `stored: false`: a redelivered update may come from an instance that died before its own enqueue. If
      // this enqueue is lost too, the periodic sweeper finds the unprojected rows (see CrdtStoreService).
      await this.notifier.enqueueProjection(session.documentId);
    } catch (error) {
      this.logger.error({ event: 'collab.enqueue_projection_failed', documentId: session.documentId, error: String(error) });
    }
    try {
      await this.maybeSnapshot(session);
    } catch (error) {
      this.logger.error({ event: 'collab.after_flush_failed', documentId: session.documentId, error: String(error) });
    }
    return true;
  }

  /** Remote edits older than COLLAB_REMOTE_CONFIRM_MS (or all of them when closing the session). */
  private unconfirmedRemote(session: Session, all: boolean): [string, { update: Uint8Array; receivedAt: number }][] {
    const deadline = Date.now() - COLLAB_REMOTE_CONFIRM_MS;
    return [...session.remotePending].filter(([, entry]) => all || entry.receivedAt <= deadline);
  }

  /** Wakes up when the oldest unconfirmed remote edit reaches its deadline, so it is persisted even without typing. */
  private scheduleRemoteCheck(session: Session): void {
    if (session.remoteTimer || session.closed || session.remotePending.size === 0) return;
    const oldest = Math.min(...[...session.remotePending.values()].map((entry) => entry.receivedAt));
    const delay = Math.max(oldest + COLLAB_REMOTE_CONFIRM_MS - Date.now(), 0) + EXPIRY_GRACE_MS;
    session.remoteTimer = setTimeout(() => {
      session.remoteTimer = null;
      void this.flushSession(session);
    }, delay);
  }

  private async maybeSnapshot(session: Session): Promise<void> {
    if (Date.now() - session.lastSnapshotAt < this.config.snapshotIntervalMs) return;
    session.lastSnapshotAt = Date.now();
    await this.versions.createSnapshot(session.documentId, session.doc, SnapshotReason.AUTO, null);
  }

  private leave(session: Session, connection: CollabConnection): void {
    this.clearAccessTimer(connection);
    this.clearTokenTimer(connection);
    if (!session.connections.delete(connection.socket)) return;
    this.metrics.connections.dec();
    const ids = [...connection.awarenessIds];
    for (const id of ids) session.awarenessOwners.delete(id);
    awarenessProtocol.removeAwarenessStates(session.awareness, ids, null);

    if (session.connections.size === 0 && !session.closed) {
      void this.flushSession(session);
      this.scheduleIdleClose(session);
    }
  }

  private scheduleIdleClose(session: Session): void {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => void this.closeIdle(session), COLLAB_SESSION_IDLE_MS);
  }

  private async closeIdle(session: Session): Promise<void> {
    session.idleTimer = null;
    if (session.closed || session.connections.size > 0) return;
    await this.flushSession(session);
    if (session.closed || session.connections.size > 0) return;
    if (session.pending.length > 0) {
      this.logger.warn({ event: 'collab.idle_close_postponed', documentId: session.documentId, pendingUpdates: session.pending.length });
      this.scheduleIdleClose(session);
      return;
    }
    await this.closeSession(session, 1000, 'Idle');
  }

  private closeSession(session: Session, code: number, reason: string): Promise<void> {
    if (session.closed) return this.closing.get(session.documentId) ?? Promise.resolve();
    session.closed = true;
    session.closeCode = code;
    session.closeReason = reason;
    const done = this.finishClose(session, code, reason).finally(() => this.closing.delete(session.documentId));
    this.closing.set(session.documentId, done);
    return done;
  }

  /** Closing persists everything, remote pending edits included, with a few retries before giving up loudly. */
  private async finishClose(session: Session, code: number, reason: string): Promise<void> {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    if (session.remoteTimer) clearTimeout(session.remoteTimer);
    for (let attempt = 1; attempt <= CLOSE_FLUSH_ATTEMPTS; attempt++) {
      await this.flushSession(session, true).catch(() => undefined);
      if (session.pending.length === 0 && session.remotePending.size === 0) break;
      if (attempt < CLOSE_FLUSH_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, this.config.persistDebounceMs));
    }
    if (session.flushTimer) clearTimeout(session.flushTimer);
    if (session.publishTimer) clearTimeout(session.publishTimer);
    if (session.pending.length > 0 || session.remotePending.size > 0) {
      this.logger.error({
        event: 'collab.unsaved_updates_on_close',
        documentId: session.documentId,
        pendingUpdates: session.pending.length,
        unconfirmedRemoteUpdates: session.remotePending.size,
        reason,
      });
    }
    for (const connection of session.connections.values()) {
      this.clearAccessTimer(connection);
      this.clearTokenTimer(connection);
      connection.socket.close(code, reason);
    }
    session.connections.clear();
    session.awarenessOwners.clear();
    session.awareness.destroy();
    session.doc.destroy();
    this.sessions.delete(session.documentId);
    this.metrics.sessions.set(this.sessions.size);
    await this.bus.markLive(session.documentId, false).catch(() => undefined);
    this.logger.log({ event: 'collab.session_closed', documentId: session.documentId, reason });
  }

  private onRemoteUpdate(event: CollabEventOf<'document-update'>): void {
    if (event.origin === this.bus.instanceId) return;
    const session = this.sessions.get(event.documentId);
    if (!session || session.closed) return;
    const update = new Uint8Array(Buffer.from(event.update, 'base64'));
    Y.applyUpdate(session.doc, update, REMOTE_ORIGIN);
    session.approxBytes += update.byteLength;
    // `stored` updates are already in the database (a restore, or a sync answer from an idle session): nothing to
    // watch. Everything else is tracked until its sender confirms it was persisted.
    if (event.stored) return;
    session.remotePending.set(sha256Hex(update), { update, receivedAt: Date.now() });
    this.scheduleRemoteCheck(session);
  }

  private onRemotePersisted(event: CollabEventOf<'updates-persisted'>): void {
    if (event.origin === this.bus.instanceId) return;
    const session = this.sessions.get(event.documentId);
    if (!session) return;
    for (const hash of event.hashes) session.remotePending.delete(hash);
  }

  /**
   * Answers another instance that just opened this document: sends the part of our state it is missing. The answer
   * is marked `stored` only when this session has nothing unsaved; otherwise the requester treats it as remote
   * pending and persists it itself if we fail to.
   */
  private async onSyncRequest(event: CollabEventOf<'sync-request'>): Promise<void> {
    if (event.origin === this.bus.instanceId) return;
    const session = this.sessions.get(event.documentId);
    if (!session || session.closed) return;
    const missing = Y.encodeStateAsUpdate(session.doc, Buffer.from(event.stateVector, 'base64'));
    // An empty Yjs update encodes to two bytes: the requester is already up to date.
    if (missing.length <= 2) return;
    const stored =
      !session.saving && session.pending.length === 0 && session.outgoing.length === 0 && session.remotePending.size === 0;
    await this.bus.publish({
      type: 'document-update',
      documentId: event.documentId,
      update: Buffer.from(missing).toString('base64'),
      origin: this.bus.instanceId,
      stored,
    });
    this.logger.log({ event: 'collab.sync_answered', documentId: event.documentId, bytes: missing.length, stored });
  }

  private async onFlushRequest(event: CollabEventOf<'flush-request'>): Promise<void> {
    const session = this.sessions.get(event.documentId);
    if (!session) return;
    if (event.reason === 'restore') {
      // Stop editing before the final flush: once the sockets are closed nothing new can arrive, so the flush below
      // persists everything the restore will be based on. Clients get a non-terminal close code, show "restoring"
      // and reconnect; joins are refused until the restore finishes (or its lock expires).
      session.restoringUntil = Date.now() + COLLAB_RESTORE_LOCK_MS;
      for (const connection of session.connections.values()) {
        connection.socket.close(WS_CLOSE.RESTORING, 'A version is being restored');
      }
    }
    const ok = await this.flushSession(session);
    await this.bus.publish({ type: 'flush-done', requestId: event.requestId, ok });
  }

  private onRestoreFinished(event: CollabEventOf<'restore-finished'>): void {
    const session = this.sessions.get(event.documentId);
    if (session) session.restoringUntil = 0;
  }

  private async onDocumentsDeleted(event: CollabEventOf<'documents-deleted'>): Promise<void> {
    const close = (session: Session) => this.closeSession(session, WS_CLOSE.DOCUMENT_DELETED, 'Document deleted');
    await Promise.all(
      event.documentIds.map(async (id) => {
        const loading = this.loading.get(id);
        const session = loading ? await loading.catch(() => undefined) : this.sessions.get(id);
        if (session) await close(session);
      }),
    );
  }

  private async onAccessChanged(event: CollabEventOf<'access-changed'>): Promise<void> {
    const affected = [...this.sessions.values()].filter(
      (session) =>
        (event.workspaceId !== undefined && session.workspaceId === event.workspaceId) ||
        (event.documentIds?.includes(session.documentId) ?? false),
    );
    for (const session of affected) {
      const targets = [...session.connections.values()].filter(
        (connection) => !event.userIds || event.userIds.includes(connection.userId),
      );
      await this.recheckConnections(session, targets);
    }
  }

  private async recheckConnections(session: Session, connections: CollabConnection[]): Promise<void> {
    const direct = connections.filter((connection) => !connection.shareToken);
    const viaLink = connections.filter((connection) => connection.shareToken);
    const [permissions] = await Promise.all([
      this.access.permissionsAmong(
        session.documentId,
        direct.map((connection) => connection.userId),
      ),
      ...viaLink.map((connection) => this.recheckAccess(session, connection)),
    ]);
    for (const connection of direct) {
      this.applyAccess(session, connection, permissions.get(connection.userId) ?? null, null);
    }
  }

  private async recheckAccess(session: Session, connection: CollabConnection): Promise<void> {
    const access = await this.access.resolve({
      userId: connection.userId,
      documentId: session.documentId,
      shareToken: connection.shareToken,
    });
    this.applyAccess(session, connection, access?.permissions ?? null, access?.linkExpiresAt ?? null);
  }

  private applyAccess(
    session: Session,
    connection: CollabConnection,
    permissions: DocumentPermissions | null,
    linkExpiresAt: Date | null,
  ): void {
    if (!session.connections.has(connection.socket)) return;
    if (!permissions?.canView) {
      this.clearAccessTimer(connection);
      connection.socket.close(WS_CLOSE.FORBIDDEN, 'Access revoked');
      this.logger.log({ event: 'collab.access_revoked', documentId: session.documentId, userId: connection.userId });
    } else if (permissions.canEdit !== connection.canEdit) {
      this.clearAccessTimer(connection);
      connection.socket.close(WS_CLOSE.PERMISSIONS_CHANGED, 'Permissions changed');
    } else {
      this.scheduleAccessCheck(session, connection, linkExpiresAt);
    }
  }

  private scheduleAccessCheck(session: Session, connection: CollabConnection, expiresAt: Date | null): void {
    this.clearAccessTimer(connection);
    connection.accessExpiresAt = expiresAt;
    if (!connection.shareToken || !expiresAt) return;
    const delay = Math.min(Math.max(expiresAt.getTime() - Date.now() + EXPIRY_GRACE_MS, 0), MAX_TIMER_MS);
    connection.accessTimer = setTimeout(() => {
      connection.accessTimer = null;
      void this.recheckAccess(session, connection).catch((error: unknown) =>
        this.logger.warn({ event: 'collab.access_check_failed', documentId: session.documentId, error: String(error) }),
      );
    }, delay);
  }

  private scheduleTokenExpiry(session: Session, connection: CollabConnection): void {
    this.clearTokenTimer(connection);
    if (!connection.tokenExpiresAt) return;
    const delay = Math.min(Math.max(connection.tokenExpiresAt.getTime() - Date.now(), 0), MAX_TIMER_MS);
    connection.tokenTimer = setTimeout(() => {
      connection.tokenTimer = null;
      if (!session.connections.has(connection.socket)) return;
      this.logger.log({ event: 'collab.token_expired', documentId: session.documentId, userId: connection.userId });
      connection.socket.close(WS_CLOSE.TOKEN_EXPIRED, 'Access token expired');
    }, delay);
  }

  private clearTokenTimer(connection: CollabConnection): void {
    if (connection.tokenTimer) clearTimeout(connection.tokenTimer);
    connection.tokenTimer = null;
  }

  private clearAccessTimer(connection: CollabConnection): void {
    if (connection.accessTimer) clearTimeout(connection.accessTimer);
    connection.accessTimer = null;
  }

  /** Limit: a socket whose unsent buffer would exceed COLLAB_MAX_BUFFERED_BYTES is dropped (slow consumer). */
  private send(connection: CollabConnection, message: Uint8Array): void {
    if (connection.socket.readyState !== OPEN) return;
    if (connection.socket.bufferedAmount + message.byteLength > COLLAB_MAX_BUFFERED_BYTES) {
      this.metrics.slowConsumersDropped.inc();
      this.logger.warn({ event: 'collab.slow_consumer_dropped', userId: connection.userId, buffered: connection.socket.bufferedAmount });
      connection.socket.terminate();
      return;
    }
    connection.socket.send(message, (error) => {
      if (error) connection.socket.close();
    });
  }
}
