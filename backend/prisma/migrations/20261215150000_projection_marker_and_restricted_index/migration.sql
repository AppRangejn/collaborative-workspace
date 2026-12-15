-- Every appended update must eventually be projected (title/text/blocks, search, tree, public pages), even when
-- enqueueing the projection job failed or the process died right after the append. The projection job stamps the
-- rows it applied; a periodic sweeper re-enqueues documents that still have unstamped rows, and compaction only
-- folds stamped rows away. Rows that exist before this migration stay NULL and are re-projected once by the
-- sweeper (a projection with unchanged content writes nothing).
ALTER TABLE "document_updates" ADD COLUMN "projected_at" TIMESTAMPTZ(3);

CREATE INDEX "document_updates_unprojected_idx" ON "document_updates" ("created_at") WHERE "projected_at" IS NULL;

-- Search and trash ask "does this workspace have any restricted page?" before resolving the whole tree.
CREATE INDEX "documents_restricted_idx" ON "documents" ("workspace_id") WHERE "member_access" IS NOT NULL;
