import { describe, expect, it, vi } from 'vitest';
import { jitterReconnects, reconnectDelay, RECONNECT_MAX_MS } from '@/components/editor/jittered-reconnect';

type Listener = (event: CloseEvent | null) => void;

function fakeProvider() {
  const listeners: Listener[] = [];
  const provider = {
    shouldConnect: true,
    wsUnsuccessfulReconnects: 0,
    shouldReconnect: (event: CloseEvent) => !(event.code >= 4400 && event.code < 4500),
    connect: vi.fn(() => {
      provider.shouldConnect = true;
    }),
    on: (_name: string, listener: Listener) => listeners.push(listener),
    off: (_name: string, listener: Listener) => listeners.splice(listeners.indexOf(listener), 1),
    close(event: CloseEvent | null) {
      for (const listener of [...listeners]) listener(event);
      provider.wsUnsuccessfulReconnects++;
    },
  };
  return provider;
}

const closeEvent = (code: number) => ({ code, reason: '' }) as CloseEvent;

describe('jittered reconnect', () => {
  it('spreads delays between half and the full exponential cap', () => {
    expect(reconnectDelay(1, () => 0)).toBe(125);
    expect(reconnectDelay(1, () => 1)).toBe(250);
    expect(reconnectDelay(3, () => 0.5)).toBe(750);
    expect(reconnectDelay(20, () => 1)).toBe(RECONNECT_MAX_MS);
    expect(reconnectDelay(20, () => 0)).toBe(RECONNECT_MAX_MS / 2);
  });

  it('a thousand clients dropped at once do not come back in the same instant', () => {
    const delays = Array.from({ length: 1000 }, () => reconnectDelay(4));
    const buckets = new Set(delays.map((delay) => Math.floor(delay / 100)));
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...delays)).toBeLessThanOrEqual(2000);
    expect(buckets.size).toBeGreaterThanOrEqual(9);
  });

  it('takes over the built-in retry and reconnects after a jittered delay', () => {
    vi.useFakeTimers();
    const provider = fakeProvider();
    const reconnects = jitterReconnects(provider as never, { random: () => 1 });

    provider.close(closeEvent(1006));
    expect(provider.shouldConnect).toBe(false);
    vi.advanceTimersByTime(249);
    expect(provider.connect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(provider.connect).toHaveBeenCalledTimes(1);
    expect(provider.shouldConnect).toBe(true);

    reconnects.dispose();
    vi.useRealTimers();
  });

  it('does not reconnect after a terminal close code or a deliberate disconnect', () => {
    vi.useFakeTimers();
    const provider = fakeProvider();
    jitterReconnects(provider as never);

    provider.close(closeEvent(4403));
    vi.advanceTimersByTime(RECONNECT_MAX_MS);
    expect(provider.connect).not.toHaveBeenCalled();

    provider.shouldConnect = false;
    provider.close(null);
    vi.advanceTimersByTime(RECONNECT_MAX_MS);
    expect(provider.connect).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('coming back online skips the remaining wait, and dispose cancels it', () => {
    vi.useFakeTimers();
    const provider = fakeProvider();
    const reconnects = jitterReconnects(provider as never);

    provider.close(closeEvent(1006));
    expect(reconnects.reconnectNow()).toBe(true);
    expect(provider.connect).toHaveBeenCalledTimes(1);
    expect(reconnects.reconnectNow()).toBe(false);

    provider.close(closeEvent(1006));
    reconnects.dispose();
    vi.advanceTimersByTime(RECONNECT_MAX_MS);
    expect(provider.connect).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
