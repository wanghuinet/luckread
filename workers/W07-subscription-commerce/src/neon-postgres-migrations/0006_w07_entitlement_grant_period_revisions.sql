-- GENERATED FILE. Do not hand-edit.
-- Source template: scripts/neon/templates/w07-entitlement-grant-period-revisions-postgres.sql.

-- W07 / D1-01 grant period revision history.
-- Preserve every effective-period change as an immutable grant version event.
BEGIN;
ALTER TABLE membership_entitlement_grant_events
  ADD COLUMN expires_at_before TIMESTAMPTZ,
  ADD COLUMN expires_at_after TIMESTAMPTZ;
CREATE INDEX ix_membership_entitlement_grant_events_expiry_revision
  ON membership_entitlement_grant_events (grant_id, grant_version)
  WHERE expires_at_before IS NOT NULL OR expires_at_after IS NOT NULL;
COMMIT;
