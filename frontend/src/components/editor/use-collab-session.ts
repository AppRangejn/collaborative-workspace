'use client';

import { useEffect, useState } from 'react';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { closeReasonFromCode, RESTORING_CLOSE_CODE, type CollabStatus, type ConnectionState } from './collab-status';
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

export interface CollabConnection {
  doc: Y.Doc;
  provider: WebsocketProvider;
}

export interface CollabSession {
  /** Null until the effect has created the document and its provider (and on the server). */
  connection: CollabConnection | null;
  status: CollabStatus;
}

const INITIAL_STATUS: CollabStatus = { state: 'connecting', closeReason: null, hasUnsyncedChanges: false };

/**
 * The Y.Doc and its provider are created inside the effect, not in render (`useMemo`): React StrictMode runs every
 * effect twice (setup, cleanup, setup), and a memoized pair would be destroyed by the first cleanup and then reused,
 * already dead, by the second setup. Each effect run owns exactly the objects it creates and destroys them itself.
 */
export function useCollabSession({ collabUrl, documentId, shareToken }: Options): CollabSession {
  const key = `${collabUrl}\n${documentId}\n${shareToken ?? ''}`;
  const [current, setCurrent] = useState<{ key: string; connection: CollabConnection; status: CollabStatus } | null>(null);

  useEffect(() => {
    const doc = new Y.Doc();
    const params: Record<string, string> = shareToken ? { share: shareToken } : {};
    const provider = new WebsocketProvider(collabUrl, documentId, doc, { params, connect: false, maxBackoffTime: RECONNECT_MAX_MS });
    // The pair is an external resource that can only be created here (see above), so it reaches render through state.
    // oxlint-disable-next-line react/set-state-in-effect
    setCurrent({ key, connection: { doc, provider }, status: INITIAL_STATUS });

    let online = typeof navigator === 'undefined' ? true : navigator.onLine;
    let disposed = false;
    let pendingLocal = false;
    // Set when the server closed the socket because a version is being restored; cleared by the next full sync,
    // which already contains the restored content.
    let restoring = false;
    const connectWithTicket = () => {
      void fetchCollabTicket(provider.roomname).then((ticket) => {
        if (disposed) return;
        if (ticket) provider.params = { ...provider.params, ticket };
        provider.connect();
      });
    };
    const reconnects = jitterReconnects(provider, { connect: connectWithTicket });

    // Events of a pair that was already replaced never touch the status of the new one.
    const update = (patch: Partial<CollabStatus>) =>
      setCurrent((previous) =>
        previous?.connection.provider === provider ? { ...previous, status: { ...previous.status, ...patch } } : previous,
      );
    const computeState = (): ConnectionState => {
      if (!online) return 'offline';
      if (restoring) return 'restoring';
      if (!provider.wsconnected && provider.wsUnsuccessfulReconnects > 0) return 'offline';
      if (provider.synced) return 'synced';
      return 'connecting';
    };

    const onStatus = () => update({ state: computeState() });
    const onSync = (synced: boolean) => {
      if (synced) {
        pendingLocal = false;
        restoring = false;
      }
      update({ state: computeState(), hasUnsyncedChanges: pendingLocal && !synced });
    };
    const onLocalUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === provider) return;
      if (!provider.wsconnected) {
        pendingLocal = true;
        update({ hasUnsyncedChanges: true });
      }
    };
    const onConnectionClose = (event: CloseEvent | null) => {
      if (event?.code === RESTORING_CLOSE_CODE) restoring = true;
      update({ state: computeState() });
    };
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
  }, [key, collabUrl, documentId, shareToken]);

  // After the options change, the previous pair is already destroyed: never hand it out for the new document.
  return current?.key === key ? { connection: current.connection, status: current.status } : { connection: null, status: INITIAL_STATUS };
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
