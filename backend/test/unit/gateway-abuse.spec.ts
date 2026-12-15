import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { TokenBucket } from '../../src/common/utils/token-bucket.js';
import { AppEnv } from '../../src/config/app-env.js';
import { validateEnv } from '../../src/config/env.validation.js';
import {
  COLLAB_HANDSHAKE_BURST,
  COLLAB_INBOUND_MESSAGE_BURST,
  COLLAB_MAX_BUFFERED_BYTES,
  COLLAB_MAX_CONNECTIONS_PER_USER,
  COLLAB_TICKET_CLOCK_SKEW_MS,
  COLLAB_USER_HANDSHAKE_BURST,
  REFRESH_TOKEN_CLEANUP_BATCH,
  REFRESH_TOKEN_CLEANUP_MAX_BATCHES,
  WS_CLOSE,
} from '../../src/constants/index.js';
import { RefreshTokensCleanupService } from '../../src/modules/auth/refresh-tokens-cleanup.processor.js';
import { CollabSessionService } from '../../src/modules/collab-gateway/collab-session.service.js';
import { CollabGateway } from '../../src/modules/collab-gateway/collab.gateway.js';
import { fakeTicketStore, freshTicket } from './support/fake-ticket-store.js';
import { generateTestKeyPair } from '../support/jwt-keys.js';

const DOC = '0190c1d2-7a3b-7c4d-8e5f-0a1b2c3d4e5f';
const metric = () => ({ inc: vi.fn(), dec: () => undefined, set: () => undefined, startTimer: () => () => undefined });

afterEach(() => {
  vi.useRealTimers();
});

function gateway(verify: (ticket: string) => Promise<unknown>) {
  const resolve = vi.fn(() => Promise.resolve(null));
  const metrics = { handshakesThrottled: metric(), ticketsReplayed: metric() };
  const tickets = fakeTicketStore();
  const instance = new CollabGateway(
    {} as never,
    { verifyCollabTicket: vi.fn(verify) } as never,
    { resolve } as never,
    {} as never,
    {} as never,
    metrics as never,
    { corsOrigins: [] } as never,
    tickets as never,
  );
  const responses: string[] = [];
  const handle = (instance as unknown as { handleUpgrade(req: unknown, socket: unknown, head: Buffer): Promise<void> }).handleUpgrade.bind(instance);
  const upgrade = async (ticket: string) => {
    let response = '';
    await handle(
      { url: `/collab/${DOC}?ticket=${ticket}`, headers: {} },
      { write: (data: string) => (response = data), destroy: () => undefined },
      Buffer.alloc(0),
    );
    responses.push(response);
    return response;
  };
  return { instance, upgrade, resolve, responses, metrics, tickets };
}

const asUser = (ticket: string) => Promise.resolve(ticket.startsWith('valid-') ? freshTicket(ticket.slice(6)) : null);

describe('collab handshake limits', () => {
  it('handshakes with forged tickets do not use up the shared budget of real users', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { upgrade, resolve } = gateway(asUser);
    for (let i = 0; i < COLLAB_HANDSHAKE_BURST * 2; i++) expect(await upgrade('forged')).toMatch(/^HTTP\/1.1 401/);
    expect(resolve).not.toHaveBeenCalled();

    await upgrade('valid-alice');
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('one user who reconnects in a loop gets 429 and does not block other users', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { upgrade, resolve } = gateway(asUser);
    for (let i = 0; i < COLLAB_USER_HANDSHAKE_BURST; i++) await upgrade('valid-mallory');
    expect(await upgrade('valid-mallory')).toMatch(/^HTTP\/1.1 429 .*\r\nRetry-After: 1\r\n/s);
    expect(resolve).toHaveBeenCalledTimes(COLLAB_USER_HANDSHAKE_BURST);

    await upgrade('valid-bob');
    expect(resolve).toHaveBeenCalledTimes(COLLAB_USER_HANDSHAKE_BURST + 1);
  });

  it('a ticket opens one socket only, and replaying it neither reaches the database nor uses up its owner\'s budget', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const stolen = freshTicket('alice');
    const { upgrade, resolve, metrics, tickets } = gateway((ticket) => Promise.resolve(ticket === 'stolen' ? stolen : freshTicket('alice')));

    await upgrade('stolen');
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(tickets.set).toHaveBeenCalledWith(`collab:ticket-used:${stolen.ticketId}`, '1', 'PX', 60_000 + COLLAB_TICKET_CLOCK_SKEW_MS, 'NX');

    for (let i = 0; i < COLLAB_USER_HANDSHAKE_BURST * 2; i++) expect(await upgrade('stolen')).toMatch(/^HTTP\/1.1 401/);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(metrics.ticketsReplayed.inc).toHaveBeenCalledTimes(COLLAB_USER_HANDSHAKE_BURST * 2);
    expect(metrics.handshakesThrottled.inc).not.toHaveBeenCalled();

    await upgrade('fresh');
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('a user cannot hold more open sockets than the per-user cap', async () => {
    const { instance, upgrade, resolve } = gateway(asUser);
    (instance as unknown as { userConnections: Map<string, number> }).userConnections.set('mallory', COLLAB_MAX_CONNECTIONS_PER_USER);
    expect(await upgrade('valid-mallory')).toMatch(/^HTTP\/1.1 429/);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('per-user buckets are forgotten once they refill', () => {
    let now = 0;
    const bucket = new TokenBucket(2, 4, () => now);
    expect(bucket.isFull()).toBe(true);
    bucket.tryTake();
    expect(bucket.isFull()).toBe(false);
    now += 500;
    expect(bucket.isFull()).toBe(true);
  });
});

function sessions() {
  const metrics = {
    sessions: metric(),
    connections: metric(),
    updatesApplied: metric(),
    updatesRejected: metric(),
    updatesPublished: metric(),
    slowConsumersDropped: metric(),
    flushes: metric(),
    flushDuration: metric(),
  };
  let release: () => void = () => undefined;
  const loaded = new Promise<void>((resolve) => (release = resolve));
  const svc = new CollabSessionService(
    { load: async () => (await loaded, { doc: new Y.Doc(), pendingUpdates: 0 }) } as never,
    { lastSnapshotAt: () => Promise.resolve(new Date()) } as never,
    {} as never,
    {} as never,
    { instanceId: 'a', on: () => undefined, publish: () => Promise.resolve(), markLive: () => Promise.resolve(), isRestoreLocked: () => Promise.resolve(false) } as never,
    metrics as never,
    { persistDebounceMs: 60_000, snapshotIntervalMs: 3_600_000, compactionThreshold: 200, flushConcurrency: 5 } as never,
  );
  return { svc, metrics, release };
}

function socket() {
  const handlers = new Map<string, Set<(data: Buffer) => void>>();
  const ws = {
    readyState: 1,
    OPEN: 1,
    bufferedAmount: 0,
    close: vi.fn(() => {
      ws.readyState = 2;
    }),
    terminate: vi.fn(),
    send: vi.fn(),
    on: (event: string, handler: (data: Buffer) => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
    },
    off: (event: string, handler: (data: Buffer) => void) => handlers.get(event)?.delete(handler),
    receive: (data: Uint8Array) => {
      for (const handler of handlers.get('message') ?? []) handler(Buffer.from(data));
    },
  };
  return ws;
}

describe('collab gateway memory under abusive or slow clients', () => {
  it('a client that floods messages while the document is still loading is closed instead of buffered', async () => {
    const { svc, release } = sessions();
    const ws = socket();
    const joining = svc.join('doc-1', 'ws-1', { socket: ws as never, userId: 'u1', displayName: 'U', canEdit: true, awarenessIds: new Set() });
    await Promise.resolve();
    for (let i = 0; i < COLLAB_INBOUND_MESSAGE_BURST + 50; i++) ws.receive(new Uint8Array([0, 2, 1, 0]));
    expect(ws.close).toHaveBeenCalledWith(WS_CLOSE.RATE_LIMITED, 'Too many messages');
    release();
    await joining;
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('a client that stops reading is dropped before its send buffer grows without bound', async () => {
    const { svc, metrics, release } = sessions();
    release();
    const slow = socket();
    const writer = socket();
    await svc.join('doc-1', 'ws-1', { socket: slow as never, userId: 'slow', displayName: 'S', canEdit: false, awarenessIds: new Set() });
    await svc.join('doc-1', 'ws-1', { socket: writer as never, userId: 'w', displayName: 'W', canEdit: true, awarenessIds: new Set() });
    const doc = (svc as unknown as { sessions: Map<string, { doc: Y.Doc }> }).sessions.get('doc-1')!.doc;

    doc.getText('t').insert(0, 'a');
    expect(slow.terminate).not.toHaveBeenCalled();
    const sent = slow.send.mock.calls.length;

    slow.bufferedAmount = COLLAB_MAX_BUFFERED_BYTES;
    writer.bufferedAmount = 0;
    doc.getText('t').insert(0, 'b');
    expect(slow.terminate).toHaveBeenCalledTimes(1);
    expect(slow.send).toHaveBeenCalledTimes(sent);
    expect(writer.terminate).not.toHaveBeenCalled();
    expect(metrics.slowConsumersDropped.inc).toHaveBeenCalledTimes(1);
  });

  it('the send buffer limit leaves room for the initial sync of the largest allowed document', () => {
    expect(COLLAB_MAX_BUFFERED_BYTES).toBeGreaterThan(16 * 1024 * 1024);
  });
});

describe('expired refresh tokens are purged', () => {
  it('deletes expired rows in batches until a short batch', async () => {
    const results = [REFRESH_TOKEN_CLEANUP_BATCH, REFRESH_TOKEN_CLEANUP_BATCH, 7];
    const executeRaw = vi.fn(() => Promise.resolve(results.shift() ?? 0));
    const removed = await new RefreshTokensCleanupService({ $executeRaw: executeRaw } as never).run(new Date('2026-12-14T12:00:00Z'));
    expect(removed).toBe(REFRESH_TOKEN_CLEANUP_BATCH * 2 + 7);
    expect(executeRaw).toHaveBeenCalledTimes(3);
    const [sql, now] = executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, Date];
    expect(sql.join('?')).toMatch(/DELETE FROM refresh_tokens[\s\S]*expires_at < \?/);
    expect(now).toEqual(new Date('2026-12-14T12:00:00Z'));
  });

  it('stops after the batch cap so one run never holds the table for long', async () => {
    const executeRaw = vi.fn(() => Promise.resolve(REFRESH_TOKEN_CLEANUP_BATCH));
    await new RefreshTokensCleanupService({ $executeRaw: executeRaw } as never).run();
    expect(executeRaw).toHaveBeenCalledTimes(REFRESH_TOKEN_CLEANUP_MAX_BATCHES);
  });
});

describe('deployment secrets', () => {
  const base = {
    API_PORT: 4000,
    COLLAB_PORT: 4001,
    CORS_ORIGINS: 'https://docs.example.com',
    DATABASE_URL: 'postgresql://u:p@db:5432/app',
    REDIS_URL: 'redis://redis:6379',
    JWT_ACCESS_TTL_SECONDS: 900,
    JWT_REFRESH_TTL_SECONDS: 2592000,
    S3_ENDPOINT: 'http://minio:9000',
    S3_PUBLIC_ENDPOINT: 'https://files.example.com',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: 'access',
    S3_BUCKET: 'bucket',
    FRONTEND_URL: 'https://docs.example.com',
    COLLAB_PERSIST_DEBOUNCE_MS: 2000,
    COLLAB_COMPACTION_THRESHOLD: 200,
    COLLAB_SNAPSHOT_INTERVAL_MS: 600000,
  };
  const developmentSecrets = {
    JWT_PRIVATE_KEY: 'MC4CAQAwBQYDK2VwBCIEII2JFNd4yJFLRfmI5dEviHmCNvAPPn+xazPFAo8blZH2',
    JWT_PUBLIC_KEY: 'MCowBQYDK2VwAyEAbSE5mAoYqRIBqkkytVisWMHQ6UDbdm21jP10mxcVMrs=',
    JWT_REFRESH_SECRET: 'dev-refresh-secret-change-me-0123456789abcdef',
    FRONTEND_REVALIDATE_SECRET: 'dev-revalidate-secret-change-me',
    INTERNAL_API_SECRET: 'dev-internal-api-secret-change-me',
    BILLING_WEBHOOK_SECRET: 'dev-billing-webhook-secret',
    S3_SECRET_KEY: 'minioadmin',
  };
  const strong = (seed: string) => `${seed}-9f3c1a7e5b2d4c6e8a0f1b3d5e7c9a2b`;
  const keys = generateTestKeyPair();
  const realSecrets = {
    JWT_PRIVATE_KEY: keys.privateKey,
    JWT_PUBLIC_KEY: keys.publicKey,
    JWT_REFRESH_SECRET: strong('r'),
    FRONTEND_REVALIDATE_SECRET: strong('v'),
    INTERNAL_API_SECRET: strong('i'),
    BILLING_WEBHOOK_SECRET: strong('b'),
    S3_SECRET_KEY: strong('s'),
    METRICS_TOKEN: strong('m'),
  };
  const errorOf = (env: Record<string, unknown>): string => {
    try {
      validateEnv(env);
      return '';
    } catch (thrown) {
      return String(thrown);
    }
  };

  it('the values from .env.example still work in development', () => {
    expect(() => validateEnv({ ...base, ...developmentSecrets, APP_ENV: AppEnv.Development })).not.toThrow();
  });

  it('staging and production refuse to start with the development or template secrets', () => {
    for (const env of [AppEnv.Staging, AppEnv.Production]) {
      const error = errorOf({ ...base, ...developmentSecrets, METRICS_TOKEN: '<random-string-min-16-chars>', APP_ENV: env });
      const secrets = Object.keys(developmentSecrets).filter((name) => !name.startsWith('JWT_P'));
      for (const name of [...secrets, 'METRICS_TOKEN']) expect(error).toContain(`${name}: the development`);
      expect(error).toContain('JWT_PUBLIC_KEY: the development key pair');
    }
  });

  it('staging refuses a secret reused for another purpose', () => {
    const error = errorOf({ ...base, ...realSecrets, INTERNAL_API_SECRET: realSecrets.FRONTEND_REVALIDATE_SECRET, APP_ENV: AppEnv.Staging });
    expect(error).toMatch(/FRONTEND_REVALIDATE_SECRET: must not be reused as INTERNAL_API_SECRET/);
  });

  it('refuses a private key that does not match the public key, and keys that are not Ed25519', () => {
    const other = generateTestKeyPair();
    expect(errorOf({ ...base, ...realSecrets, JWT_PRIVATE_KEY: other.privateKey, APP_ENV: AppEnv.Development })).toContain(
      'JWT_PRIVATE_KEY: does not match JWT_PUBLIC_KEY',
    );
    expect(errorOf({ ...base, ...realSecrets, JWT_PUBLIC_KEY: 'bm90LWEta2V5', APP_ENV: AppEnv.Development })).toContain('JWT_PUBLIC_KEY:');
  });

  it('processes without the private key (collab, worker) start with the public key alone', () => {
    const { JWT_PRIVATE_KEY: _omitted, ...publicOnly } = realSecrets;
    expect(() => validateEnv({ ...base, ...publicOnly, APP_ENV: AppEnv.Staging })).not.toThrow();
  });

  it('staging starts with real secrets', () => {
    expect(() => validateEnv({ ...base, ...realSecrets, APP_ENV: AppEnv.Staging })).not.toThrow();
  });
});
