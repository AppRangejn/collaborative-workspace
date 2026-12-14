import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { LOGIN_LIMITS } from '../../src/constants/index.js';
import { trackByRefreshToken, trackByUser, trackGlobally } from '../../src/infrastructure/throttler/throttle-trackers.js';
import { LoginAttemptsService } from '../../src/modules/auth/login-attempts.service.js';

class FakeRedis {
  readonly values = new Map<string, number>();

  mget(...keys: string[]) {
    return Promise.resolve(keys.map((key) => (this.values.has(key) ? String(this.values.get(key)) : null)));
  }

  del(key: string) {
    this.values.delete(key);
    return Promise.resolve(1);
  }

  pttl() {
    return Promise.resolve(30_000);
  }

  multi() {
    const ops: (() => void)[] = [];
    const chain = {
      incr: (key: string) => {
        ops.push(() => this.values.set(key, (this.values.get(key) ?? 0) + 1));
        return chain;
      },
      pexpire: () => chain,
      exec: () => {
        ops.forEach((op) => op());
        return Promise.resolve([]);
      },
    };
    return chain;
  }
}

const request = (extra: Record<string, unknown>) => ({ ip: '203.0.113.7', headers: {}, ...extra });

describe('rate-limit trackers do not depend on a client-controlled IP', () => {
  it('keys authenticated traffic by user, so a spoofed X-Forwarded-For does not open a new bucket', async () => {
    const a = await trackByUser(request({ ip: '198.51.100.1', user: { id: 'u-1', email: 'a@x' } }));
    const b = await trackByUser(request({ ip: '198.51.100.2', user: { id: 'u-1', email: 'a@x' } }));
    expect(a).toBe('user:u-1');
    expect(b).toBe(a);
  });

  it('keys refresh by the token hash and registration by a single global bucket', async () => {
    const first = await trackByRefreshToken(request({ ip: '198.51.100.1', body: { refreshToken: 'token-value-1234567890' } }));
    const second = await trackByRefreshToken(request({ ip: '198.51.100.9', body: { refreshToken: 'token-value-1234567890' } }));
    expect(first).toMatch(/^refresh:[0-9a-f]{64}$/);
    expect(second).toBe(first);
    expect(first).not.toContain('token-value');
    expect(await trackGlobally()).toBe('global');
  });
});

describe('LoginAttemptsService', () => {
  const setup = () => {
    const redis = new FakeRedis();
    return { redis, attempts: new LoginAttemptsService(redis as unknown as Redis) };
  };

  it('locks an account only after repeated failures and a successful sign-in resets the counter', async () => {
    const { attempts } = setup();
    for (let i = 0; i < LOGIN_LIMITS.ACCOUNT_FAILURES - 1; i++) await attempts.recordFailure('victim@x.test');
    await expect(attempts.assertAllowed('victim@x.test')).resolves.toBeUndefined();
    await attempts.recordSuccess('victim@x.test');
    await attempts.recordFailure('victim@x.test');
    await expect(attempts.assertAllowed('victim@x.test')).resolves.toBeUndefined();
    for (let i = 0; i < LOGIN_LIMITS.ACCOUNT_FAILURES; i++) await attempts.recordFailure('victim@x.test');
    await expect(attempts.assertAllowed('victim@x.test')).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    await expect(attempts.assertAllowed('other@x.test')).resolves.toBeUndefined();
  });

  it('caps password spraying across many accounts with a global failure budget', async () => {
    const { attempts } = setup();
    for (let i = 0; i < LOGIN_LIMITS.GLOBAL_FAILURES; i++) await attempts.recordFailure(`user-${i}@x.test`);
    await expect(attempts.assertAllowed('fresh@x.test')).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });
});
