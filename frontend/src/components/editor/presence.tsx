'use client';

import { useEffect, useState } from 'react';
import type { WebsocketProvider } from 'y-websocket';

export interface PresenceUser {
  clientId: number;
  name: string;
  color: string;
}

const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4f46e5'];

export function colorFor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length] ?? '#52525b';
}

function readUsers(provider: WebsocketProvider): PresenceUser[] {
  const users: PresenceUser[] = [];
  provider.awareness.getStates().forEach((state, clientId) => {
    const user = (state as { user?: { name?: unknown; color?: unknown } }).user;
    if (typeof user?.name === 'string' && typeof user.color === 'string') {
      users.push({ clientId, name: user.name, color: user.color });
    }
  });
  return users;
}

export function usePresence(provider: WebsocketProvider): PresenceUser[] {
  const [users, setUsers] = useState<PresenceUser[]>(() => readUsers(provider));
  useEffect(() => {
    const onChange = () => setUsers(readUsers(provider));
    provider.awareness.on('change', onChange);
    onChange();
    return () => provider.awareness.off('change', onChange);
  }, [provider]);
  return users;
}

export function PresenceAvatars({ users, selfClientId }: { users: PresenceUser[]; selfClientId: number }) {
  if (users.length === 0) return null;
  return (
    <ul className="flex -space-x-2" aria-label="People on this page">
      {users.map((user) => (
        <li
          key={user.clientId}
          title={user.clientId === selfClientId ? `${user.name} (you)` : user.name}
          className="flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-semibold text-white"
          style={{ backgroundColor: user.color }}
        >
          {user.name.slice(0, 1).toUpperCase()}
        </li>
      ))}
    </ul>
  );
}
