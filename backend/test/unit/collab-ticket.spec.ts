import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLAB_TICKET_TTL_SECONDS } from '../../src/constants/index.js';
import { generateTestKeyPair, signRaw, tokenService } from '../support/jwt-keys.js';

const DOC = '0190c1d2-7a3b-7c4d-8e5f-0a1b2c3d4e5f';
const OTHER_DOC = '0190c1d2-7a3b-7c4d-8e5f-0a1b2c3d4e60';
const user = { id: 'u1', email: 'u1@example.com' };

const keys = generateTestKeyPair();

function service() {
  return tokenService(keys);
}

const decode = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as { exp: number; iat: number; jti: string };

describe('collab gateway tickets', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-14T12:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it('a ticket opens only the document it was issued for and carries the session expiry', async () => {
    const tokens = service();
    const session = new Date(Date.now() + 600_000);
    const { ticket, expiresIn } = await tokens.signCollabTicket(user, DOC, session);

    expect(expiresIn).toBe(COLLAB_TICKET_TTL_SECONDS);
    expect(decode(ticket).exp - decode(ticket).iat).toBe(COLLAB_TICKET_TTL_SECONDS);
    expect(await tokens.verifyCollabTicket(ticket, DOC)).toEqual({
      user,
      expiresAt: new Date(Math.floor(session.getTime() / 1000) * 1000),
      ticketId: decode(ticket).jti,
      ticketExpiresAt: new Date(decode(ticket).exp * 1000),
    });
    expect(await tokens.verifyCollabTicket(ticket, OTHER_DOC)).toBeNull();
  });

  it('the REST API does not accept a ticket and the gateway does not accept an access token', async () => {
    const tokens = service();
    const { ticket } = await tokens.signCollabTicket(user, DOC, new Date(Date.now() + 600_000));
    const access = await tokens.sign(user);

    expect(await tokens.verify(ticket)).toBeNull();
    expect(await tokens.verifyCollabTicket(access, DOC)).toBeNull();
  });

  it('a ticket stops opening connections after its short lifetime', async () => {
    const tokens = service();
    const { ticket } = await tokens.signCollabTicket(user, DOC, new Date(Date.now() + 600_000));
    vi.setSystemTime(Date.now() + (COLLAB_TICKET_TTL_SECONDS + 1) * 1000);
    expect(await tokens.verifyCollabTicket(ticket, DOC)).toBeNull();
  });

  it('every ticket carries its own id, and a ticket without one is refused', async () => {
    const tokens = service();
    const session = new Date(Date.now() + 600_000);
    const first = await tokens.signCollabTicket(user, DOC, session);
    const second = await tokens.signCollabTicket(user, DOC, session);
    expect(decode(first.ticket).jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(decode(first.ticket).jti).not.toBe(decode(second.ticket).jti);

    const withoutId = await signRaw(
      keys.privateKey,
      { sub: user.id, email: user.email, typ: 'collab', doc: DOC, sexp: Math.floor(session.getTime() / 1000) },
      COLLAB_TICKET_TTL_SECONDS,
    );
    expect(await tokens.verifyCollabTicket(withoutId, DOC)).toBeNull();
  });

  it('a ticket never outlives the session it was issued from', async () => {
    const tokens = service();
    const { expiresIn } = await tokens.signCollabTicket(user, DOC, new Date(Date.now() + 10_000));
    expect(expiresIn).toBe(10);
  });

  it('tokens signed by another key pair are refused', async () => {
    const foreign = tokenService(generateTestKeyPair());
    const access = await foreign.sign(user);
    const { ticket } = await foreign.signCollabTicket(user, DOC, new Date(Date.now() + 600_000));
    expect(await service().verify(access)).toBeNull();
    expect(await service().verifyCollabTicket(ticket, DOC)).toBeNull();
  });

  it('an HS256 token keyed with the public key is refused (no algorithm confusion)', async () => {
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, email: user.email, typ: 'access', exp: now + 900 })}`;
    const signature = createHmac('sha256', keys.publicKey).update(unsigned).digest('base64url');
    expect(await service().verify(`${unsigned}.${signature}`)).toBeNull();
  });

  it('a process with only the public key verifies tokens but cannot issue them', async () => {
    const verifier = tokenService({ publicKey: keys.publicKey });
    expect(verifier.canSign).toBe(false);
    expect(await verifier.verify(await service().sign(user))).toEqual(user);
    expect(() => verifier.sign(user)).toThrow(/JWT_PRIVATE_KEY/);
  });
});
