import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { AWARENESS_STATE_MAX_BYTES } from '../../constants/index.js';

export interface AwarenessOwner {
  displayName: string;
}

export const MAX_AWARENESS_IDS_PER_CONNECTION = 4;

const COLOR = /^#[0-9a-f]{6}$/i;
const DEFAULT_COLOR = '#71717a';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function sanitizeState(raw: string, owner: AwarenessOwner): string | null {
  if (raw === 'null') return raw;
  if (raw.length > AWARENESS_STATE_MAX_BYTES) return null;
  let state: unknown;
  try {
    state = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(state)) return null;
  const user = isRecord(state.user) ? state.user : {};
  const color = typeof user.color === 'string' && COLOR.test(user.color) ? user.color : DEFAULT_COLOR;
  return JSON.stringify({ user: { name: owner.displayName, color }, ...(state.cursor !== undefined && { cursor: state.cursor }) });
}

export function sanitizeAwarenessUpdate<T extends AwarenessOwner>(
  update: Uint8Array,
  owner: T,
  owners: ReadonlyMap<number, T>,
): Uint8Array | null {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  const owned = [...owners.values()].filter((candidate) => candidate === owner).length;
  let claimed = 0;
  const kept: { clientId: number; clock: number; state: string }[] = [];

  for (let i = 0; i < count; i++) {
    const clientId = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const raw = decoding.readVarString(decoder);
    const current = owners.get(clientId);
    if (current !== undefined && current !== owner) continue;
    if (current === undefined) {
      if (owned + claimed >= MAX_AWARENESS_IDS_PER_CONNECTION) continue;
      claimed += 1;
    }
    const state = sanitizeState(raw, owner);
    if (state !== null) kept.push({ clientId, clock, state });
  }

  if (kept.length === 0) return null;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, kept.length);
  for (const entry of kept) {
    encoding.writeVarUint(encoder, entry.clientId);
    encoding.writeVarUint(encoder, entry.clock);
    encoding.writeVarString(encoder, entry.state);
  }
  return encoding.toUint8Array(encoder);
}
