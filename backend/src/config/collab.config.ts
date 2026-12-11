import { registerAs } from '@nestjs/config';

export const collabConfig = registerAs('collab', () => ({
  persistDebounceMs: Number(process.env.COLLAB_PERSIST_DEBOUNCE_MS),
  compactionThreshold: Number(process.env.COLLAB_COMPACTION_THRESHOLD),
  snapshotIntervalMs: Number(process.env.COLLAB_SNAPSHOT_INTERVAL_MS),
}));
