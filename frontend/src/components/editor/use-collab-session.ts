'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { closeReasonFromCode, type CollabStatus } from './collab-status';
import { jitterReconnects, RECONNECT_MAX_MS } from './jittered-reconnect';

interface Options {
  collabUrl: string;
  documentId: string;
  shareToken?: string;
}

export async function fetchCollabTicket(documentId: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/auth/collab-ticket?documentId=${encodeURIComponent(documentId)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!response.ok) return null;
    return ((await response.json()) as { ticket: string }).ticket;
  } catch {
    return null;
  }
}

export interface CollabSession {
  doc: Y.Doc;
  provider: WebsocketProvider;
  status: CollabStatus;
}

export function useCollabSession({ collabUrl, documentId, shareToken }: Options): CollabSession {
  const session = useMemo(() => {
    const doc = new Y.Doc();
    const params: Record<string, string> = shareToken ? { share: shareToken } : {};
    const provider = new WebsocketProvider(collabUrl, documentId, doc, { params, connect: false, maxBackoffTime: RECONNECT_MAX_MS });
    return { doc, provider };
  }, [collabUrl, documentId, shareToken]);

  const [status, setStatus] = useState<CollabStatus>({ state: 'connecting', closeReason: null, hasUnsyncedChanges: false });
  const pendingLocal = useRef(false);

  useEffect(() => {
    const { doc, provider } = session;
    let online = typeof navigator === 'undefined' ? true : navigator.onLine;
    let disposed = false;
    const connectWithTicket = () => {
      void fetchCollabTicket(provider.roomname).then((ticket) => {
        if (disposed) return;
        if (ticket) provider.params = { ...provider.params, ticket };
        provider.connect();
      });
    };
    const reconnects = jitterReconnects(provider, { connect: connectWithTicket });

    const update = (patch: Partial<CollabStatus>) => setStatus((previous) => ({ ...previous, ...patch }));
    const computeState = () => {
      if (!online || (!provider.wsconnected && provider.wsUnsuccessfulReconnects > 0)) return 'offline' as const;
      if (provider.synced) return 'synced' as const;
      return 'connecting' as const;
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
    const onConnectionClose = () => update({ state: computeState() });
    const onClosed = ({ code }: { code: number }) => update({ state: 'closed', closeReason: closeReasonFromCode(code) });
    const onOnline = () => {
      online = true;
      if (!reconnects.reconnectNow() && provider.shouldConnect && !provider.wsconnected) connectWithTicket();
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
    connectWithTicket();

    return () => {
      disposed = true;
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
