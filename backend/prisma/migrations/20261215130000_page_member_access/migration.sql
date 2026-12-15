-- Per-page cap on what workspace members get from their role; inherited by subpages (NULL = no cap).
CREATE TYPE "page_member_access" AS ENUM ('NONE', 'VIEW', 'COMMENT');

ALTER TABLE "documents" ADD COLUMN "member_access" "page_member_access";
