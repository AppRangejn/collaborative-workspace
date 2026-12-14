import { vi } from 'vitest';

export function fakeTicketStore() {
  const used = new Map<string, number>();
  const set = vi.fn((key: string, _value: string, _mode: 'PX', ttlMs: number, _condition: 'NX') => {
    if (used.has(key)) return Promise.resolve(null);
    used.set(key, ttlMs);
    return Promise.resolve('OK');
  });
  return { used, set };
}

let issued = 0;

export const freshTicket = (userId: string, lifetimeMs = 60_000) => ({
  user: { id: userId, email: `${userId}@example.com` },
  expiresAt: null,
  ticketId: `ticket-${++issued}`,
  ticketExpiresAt: new Date(Date.now() + lifetimeMs),
});
