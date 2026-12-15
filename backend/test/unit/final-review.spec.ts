import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { loadPrivateKey } from '../../src/common/utils/jwt-keys.util.js';
import { NotificationsProcessor } from '../../src/modules/notifications/notifications.processor.js';
import { generateTestKeyPair, signRaw, tokenService } from '../support/jwt-keys.js';

describe('access tokens', () => {
  const keys = generateTestKeyPair();
  const tokens = tokenService(keys);

  it('are rejected without an expiry, even when correctly signed', async () => {
    const forever = await new SignJWT({ email: 'u@example.com', typ: 'access' })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setSubject('u1')
      .setIssuedAt()
      .sign(loadPrivateKey(keys.privateKey));
    expect(await tokens.verify(forever)).toBeNull();
  });

  it('are rejected without a subject', async () => {
    const anonymous = await signRaw(keys.privateKey, { email: 'u@example.com', typ: 'access' }, 60);
    expect(await tokens.verify(anonymous)).toBeNull();
  });

  it('are accepted with an expiry and a subject', async () => {
    const valid = await signRaw(keys.privateKey, { email: 'u@example.com', typ: 'access', sub: 'u1' }, 60);
    expect(await tokens.verify(valid)).toEqual({ id: 'u1', email: 'u@example.com' });
  });
});

describe('document shared notifications', () => {
  const setup = (canView: boolean) => {
    const created: { dedupeKey: string; userId: string }[] = [];
    const prisma = {
      document: { findUnique: () => Promise.resolve({ title: 'Doc' }) },
      notification: {
        createMany: ({ data }: { data: { dedupeKey: string; userId: string }[] }) => {
          created.push(...data);
          return Promise.resolve({ count: data.length });
        },
      },
    };
    const access = { viewersAmong: (_documentId: string, userIds: string[]) => Promise.resolve(new Set(canView ? userIds : [])) };
    const processor = new NotificationsProcessor(prisma as never, {} as never, access as never);
    const run = (extra: Record<string, unknown> = {}) =>
      processor.process({
        name: 'notify-document-shared',
        data: { documentId: 'd', workspaceId: 'w', userId: 'guest', actorId: 'owner', level: 'VIEW', ...extra },
      } as never);
    return { created, run };
  };

  it('are keyed by the grant time, so each new grant gets its own notification', async () => {
    const { created, run } = setup(true);
    await run({ sharedAt: 1000 });
    await run({ sharedAt: 2000 });
    expect(created.map((row) => row.dedupeKey)).toEqual(['shared:d:guest:1000', 'shared:d:guest:2000']);
  });

  it('keep the old key for jobs enqueued before the grant time existed', async () => {
    const { created, run } = setup(true);
    await run();
    expect(created.map((row) => row.dedupeKey)).toEqual(['shared:d:guest:VIEW']);
  });

  it('are skipped when the recipient can no longer open the page', async () => {
    const { created, run } = setup(false);
    await run({ sharedAt: 1000 });
    expect(created).toEqual([]);
  });
});
