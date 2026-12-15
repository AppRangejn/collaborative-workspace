import { Injectable, Logger } from '@nestjs/common';
import { UNPROJECTED_GRACE_MS, UNPROJECTED_SWEEP_BATCH } from '../../../constants/index.js';
import { ContentChangeNotifier } from './content-change.notifier.js';
import { CrdtStoreService, ProjectionResult } from './crdt-store.service.js';

/**
 * Runs the document projection and fans a real change out (search index, tree cache, public page). Every caller of
 * `CrdtStoreService.project` goes through here: a projection that changed the content but whose result was dropped
 * would leave the next projection with nothing to report, and the fan-out would be skipped for good.
 */
@Injectable()
export class DocumentProjectionService {
  private readonly logger = new Logger(DocumentProjectionService.name);

  constructor(
    private readonly store: CrdtStoreService,
    private readonly notifier: ContentChangeNotifier,
  ) {}

  /**
   * `forceFanOut` is for a retried job: the failed attempt may have committed the projection before its fan-out
   * threw (or the worker died), so this attempt sees `contentChanged: false` although nobody was notified. The
   * fan-out is idempotent (deduplicated jobs, a version bump), so repeating it is harmless.
   */
  async project(documentId: string, options: { forceFanOut?: boolean } = {}): Promise<ProjectionResult | null> {
    const result = await this.store.project(documentId);
    if (!result) return null;
    if (result.contentChanged || options.forceFanOut) {
      await this.notifier.contentChanged(documentId, result.workspaceId, {
        // Whether the earlier attempt changed the title is unknown on a forced fan-out; a tree bump is cheap.
        treeChanged: result.titleChanged || Boolean(options.forceFanOut),
        publicationSlug: result.publicationSlug,
      });
    }
    if (result.pendingUpdates >= this.store.compactionThreshold) await this.notifier.enqueueCompaction(documentId);
    return result;
  }

  /** Re-enqueues projections that were lost between an append and its enqueue (see `CrdtStoreService`). */
  async sweepUnprojected(): Promise<number> {
    const documentIds = await this.store.unprojectedDocuments(UNPROJECTED_GRACE_MS, UNPROJECTED_SWEEP_BATCH);
    await Promise.all(documentIds.map((documentId) => this.notifier.enqueueProjection(documentId)));
    if (documentIds.length > 0) this.logger.warn({ event: 'collab.unprojected_swept', documents: documentIds.length });
    return documentIds.length;
  }
}
