-- PAY-007: retain the verified D20 IP authority snapshot with the content
-- aggregate and every immutable content revision. This migration is additive.
BEGIN;

ALTER TABLE contents
  ADD COLUMN IF NOT EXISTS ip_authority_snapshot_json TEXT;

ALTER TABLE content_revisions
  ADD COLUMN IF NOT EXISTS ip_id TEXT,
  ADD COLUMN IF NOT EXISTS ip_authority_snapshot_json TEXT;

COMMIT;
