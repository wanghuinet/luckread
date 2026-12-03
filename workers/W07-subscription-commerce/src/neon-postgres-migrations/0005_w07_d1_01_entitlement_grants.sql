-- GENERATED FILE. Do not hand-edit.
-- Regenerate with scripts/neon/generate-w07-entitlement-grants-postgres-migration.mjs.
-- Source template: scripts/neon/templates/w07-entitlement-grants-postgres.sql.

-- W07 / D1-01 unified entitlement grant authority.
-- D1-01 maps to the existing Neon membership database; source/order facts remain opaque references.
-- No cross-database foreign keys, seeded business rows, or production DDL are authorized here.
BEGIN;
CREATE TABLE membership_entitlement_grants (
  grant_id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT NOT NULL CHECK (length(subject_id) BETWEEN 1 AND 256),
  beneficiary_id TEXT NOT NULL CHECK (length(beneficiary_id) BETWEEN 1 AND 256),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('CREATOR','COMMUNITY','PLATFORM')),
  owner_id TEXT NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
  source_type TEXT NOT NULL CHECK (source_type IN ('SUBSCRIPTION','LIFETIME_PURCHASE','SINGLE_CONTENT_PURCHASE','COLLECTION_PURCHASE','GIFT_REDEMPTION','GROUP_SEAT','FREE_TRIAL','ADMIN_COMPLIMENTARY')),
  source_id TEXT NOT NULL CHECK (length(source_id) BETWEEN 1 AND 256),
  plan_id TEXT, offer_id TEXT, source_version INTEGER CHECK (source_version IS NULL OR source_version > 0),
  entitlement_key TEXT NOT NULL CHECK (length(entitlement_key) BETWEEN 1 AND 160),
  resource_scope_type TEXT NOT NULL CHECK (resource_scope_type IN ('GLOBAL','CREATOR','CONTENT','COLLECTION')),
  resource_scope_id TEXT NOT NULL CHECK (length(resource_scope_id) BETWEEN 1 AND 256),
  effective_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED')),
  grant_reason TEXT NOT NULL CHECK (length(grant_reason) BETWEEN 1 AND 1000),
  revoke_reason TEXT CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 1 AND 1000),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 256),
  granted_by_actor_id TEXT, w06_audit_event_id TEXT, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT membership_entitlement_grants_source_identity_unique UNIQUE
    (source_type, source_id, beneficiary_id, entitlement_key, resource_scope_type, resource_scope_id),
  CONSTRAINT membership_entitlement_grants_admin_expiry_check CHECK (
    source_type <> 'ADMIN_COMPLIMENTARY' OR (expires_at IS NOT NULL AND granted_by_actor_id IS NOT NULL AND w06_audit_event_id IS NOT NULL)),
  CONSTRAINT membership_entitlement_grants_expiry_check CHECK (expires_at IS NULL OR expires_at > effective_at),
  CONSTRAINT membership_entitlement_grants_reason_check CHECK (status NOT IN ('REVOKED','REFUNDED') OR revoke_reason IS NOT NULL)
);
CREATE INDEX ix_membership_entitlement_grants_beneficiary_access
  ON membership_entitlement_grants (beneficiary_id, owner_type, owner_id, entitlement_key, status, effective_at, expires_at);
CREATE INDEX ix_membership_entitlement_grants_source
  ON membership_entitlement_grants (source_type, source_id, status);
CREATE INDEX ix_membership_entitlement_grants_expiry
  ON membership_entitlement_grants (status, expires_at, grant_id) WHERE expires_at IS NOT NULL;
CREATE TABLE membership_entitlement_grant_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  grant_id TEXT NOT NULL REFERENCES membership_entitlement_grants(grant_id) ON DELETE RESTRICT,
  grant_version INTEGER NOT NULL CHECK (grant_version > 0),
  from_status TEXT CHECK (from_status IS NULL OR from_status IN ('PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED')),
  to_status TEXT NOT NULL CHECK (to_status IN ('PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED')),
  actor_id TEXT, reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  correlation_id TEXT NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT membership_entitlement_grant_events_version_unique UNIQUE (grant_id, grant_version),
  CONSTRAINT membership_entitlement_grant_events_idempotency_unique UNIQUE (grant_id, idempotency_key)
);
CREATE INDEX ix_membership_entitlement_grant_events_grant ON membership_entitlement_grant_events (grant_id, grant_version);
CREATE FUNCTION w07_reject_entitlement_grant_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $grant$
BEGIN
  RAISE EXCEPTION 'entitlement grant events are append-only' USING ERRCODE = '23514';
END;
$grant$;
CREATE TRIGGER membership_entitlement_grant_events_immutable_update
BEFORE UPDATE OR DELETE ON membership_entitlement_grant_events
FOR EACH ROW EXECUTE FUNCTION w07_reject_entitlement_grant_event_mutation();
COMMIT;
