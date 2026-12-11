import { registerAs } from '@nestjs/config';

export const collabConfig = registerAs('collab', () => ({
  /** Debounce between the last applied update and persisting it to Postgres. */
  persistDebounceMs: Number(process.env.COLLAB_PERSIST_DEBOUNCE_MS),
  /** Number of stored incremental updates after which they are merged into one state. */
  compactionThreshold: Number(process.env.COLLAB_COMPACTION_THRESHOLD),
  /** Interval for version-history snapshots. */
  snapshotIntervalMs: Number(process.env.COLLAB_SNAPSHOT_INTERVAL_MS),
}));
