'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { closeReasonFromCode, type CollabStatus } from './collab-status';
import { jitterReconnects, RECONNECT_MAX_MS } from './jittered-reconnect';

const TOKEN_REFRESH_MS = 4 * 60 * 1000;

interface Options {
  collabUrl: string;
  documentId: string;
  initialToken: string;
  shareToken?: string;
}

async function fetchSocketToken(): Promise<string | null> {
  try {
    const response = await fetch('/api/auth/socket-token', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return null;
    return ((await response.json()) as { token: string }).token;
  } catch {
    return null;
  }
}

export interface CollabSession {
  doc: Y.Doc;
  provider: WebsocketProvider;
  status: CollabStatus;
}

export function useCollabSession({ collabUrl, documentId, initialToken, shareToken }: Options): CollabSession {
  const session = useMemo(() => {
    const doc = new Y.Doc();
    const params: Record<string, string> = { token: initialToken };
    if (shareToken) params.share = shareToken;
    const provider = new WebsocketProvider(collabUrl, documentId, doc, { params, connect: false, maxBackoffTime: RECONNECT_MAX_MS });
    return { doc, provider };
  }, [collabUrl, documentId, initialToken, shareToken]);

  const [status, setStatus] = useState<CollabStatus>({ state: 'connecting', closeReason: null, hasUnsyncedChanges: false });
  const pendingLocal = useRef(false);

  useEffect(() => {
    const { doc, provider } = session;
    let online = typeof navigator === 'undefined' ? true : navigator.onLine;
    const reconnects = jitterReconnects(provider);

    const update = (patch: Partial<CollabStatus>) => setStatus((previous) => ({ ...previous, ...patch }));
    const computeState = () => {
      if (!online || (!provider.wsconnected && provider.wsUnsuccessfulReconnects > 0)) return 'offline' as const;
      if (provider.synced) return 'synced' as const;
      return 'connecting' as const;
    };

    const refreshToken = async () => {
      const token = await fetchSocketToken();
      if (token) provider.params = { ...provider.params, token };
    };

    const onStatus = () => update({ state: computeState() });
    const onSync = (synced: boolean) => {
      if (synced) pendingLocal.current = false;
      update({ state: computeState(), hasUnsyncedChanges: pendingLocal.current && !synced });
    };
    const onLocalUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === provider) return;
      if (!provider.wsconnected) {
        pendingLocal.current = true;
        update({ hasUnsyncedChanges: true });
      }
    };
    const onConnectionClose = () => {
      void refreshToken();
      update({ state: computeState() });
    };
    const onClosed = ({ code }: { code: number }) => update({ state: 'closed', closeReason: closeReasonFromCode(code) });
    const onOnline = () => {
      online = true;
      void refreshToken().then(() => {
        if (reconnects.reconnectNow()) return;
        if (provider.shouldConnect && !provider.wsconnected) provider.connect();
      });
      update({ state: computeState() });
    };
    const onOffline = () => {
      online = false;
      update({ state: 'offline' });
    };

    provider.on('status', onStatus);
    provider.on('sync', onSync);
    provider.on('connection-close', onConnectionClose);
    provider.on('closed', onClosed);
    doc.on('update', onLocalUpdate);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const tokenTimer = window.setInterval(() => void refreshToken(), TOKEN_REFRESH_MS);
    provider.connect();

    return () => {
      window.clearInterval(tokenTimer);
      reconnects.dispose();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      doc.off('update', onLocalUpdate);
      provider.off('status', onStatus);
      provider.off('sync', onSync);
      provider.off('connection-close', onConnectionClose);
      provider.off('closed', onClosed);
      provider.destroy();
      doc.destroy();
    };
  }, [session]);

  return { ...session, status };
}

export async function waitForSync(provider: WebsocketProvider, timeoutMs = 5000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const socket = provider.ws;
    if (provider.wsconnected && provider.synced && socket && socket.bufferedAmount === 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}
