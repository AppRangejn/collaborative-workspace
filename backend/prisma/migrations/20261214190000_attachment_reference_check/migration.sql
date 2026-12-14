ALTER TABLE "attachments" ADD COLUMN "reference_checked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT '1970-01-01 00:00:00+00';
ALTER TABLE "attachments" ALTER COLUMN "reference_checked_at" SET DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "attachments_status_reference_checked_at_idx" ON "attachments"("status", "reference_checked_at");
