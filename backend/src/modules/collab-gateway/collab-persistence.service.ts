import { Injectable } from '@nestjs/common';

/**
 * Persists Y.Doc state to Postgres (debounced incremental updates,
 * compaction into a single state vector, periodic version snapshots)
 * and restores it on a cold session start.
 */
@Injectable()
export class CollabPersistenceService {}
