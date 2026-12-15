-- The flush only appends to the log now; the author travels with the update and is projected in the background.
-- No foreign key on purpose: it is informational, must not slow down the append, and a deleted user simply leaves
-- a dangling id that the projection ignores (last_edited_by_id keeps its own ON DELETE SET NULL relation).
ALTER TABLE "document_updates" ADD COLUMN "editor_id" UUID;
