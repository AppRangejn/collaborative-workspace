import type { WebsocketProvider } from 'y-websocket';

export const RECONNECT_BASE_MS = 250;
export const RECONNECT_MAX_MS = 5000;

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const cap = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(cap / 2 + random() * (cap / 2));
}

type ReconnectingProvider = Pick<
  WebsocketProvider,
  'shouldConnect' | 'wsUnsuccessfulReconnects' | 'shouldReconnect' | 'connect' | 'on' | 'off'
>;

interface Scheduler {
  connect?: () => void;
  random?: () => number;
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface JitteredReconnect {
  reconnectNow(): boolean;
  dispose(): void;
}

export function jitterReconnects(provider: ReconnectingProvider, scheduler: Scheduler = {}): JitteredReconnect {
  const random = scheduler.random ?? Math.random;
  const schedule = scheduler.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const cancel = scheduler.clearTimeout ?? ((timer: ReturnType<typeof setTimeout>) => clearTimeout(timer));
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = scheduler.connect ?? (() => provider.connect());

  const reconnect = () => {
    timer = null;
    connect();
  };

  const onClose = (event: CloseEvent | null) => {
    if (!provider.shouldConnect) return;
    if (event && !provider.shouldReconnect(event, provider as WebsocketProvider)) return;
    provider.shouldConnect = false;
    if (timer) cancel(timer);
    timer = schedule(reconnect, reconnectDelay(provider.wsUnsuccessfulReconnects + 1, random));
  };

  provider.on('connection-close', onClose);

  return {
    reconnectNow() {
      if (timer === null) return false;
      cancel(timer);
      reconnect();
      return true;
    },
    dispose() {
      provider.off('connection-close', onClose);
      if (timer) cancel(timer);
      timer = null;
    },
  };
}
