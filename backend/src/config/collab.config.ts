import { registerAs } from '@nestjs/config';
import { databasePoolSize } from './database.config.js';

export const collabConfig = registerAs('collab', () => ({
  persistDebounceMs: Number(process.env.COLLAB_PERSIST_DEBOUNCE_MS),
  compactionThreshold: Number(process.env.COLLAB_COMPACTION_THRESHOLD),
  snapshotIntervalMs: Number(process.env.COLLAB_SNAPSHOT_INTERVAL_MS),
  flushConcurrency: Math.max(1, Math.floor(databasePoolSize() / 2)),
}));
