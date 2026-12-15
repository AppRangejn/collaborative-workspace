-- Version snapshots are stored zstd-compressed. Existing rows stay RAW and are read as before; they age out through
-- the per-reason retention limits, so no rewrite of old snapshots is needed.
CREATE TYPE "snapshot_state_encoding" AS ENUM ('RAW', 'ZSTD');

ALTER TABLE "document_snapshots" ADD COLUMN "state_encoding" "snapshot_state_encoding" NOT NULL DEFAULT 'RAW';
