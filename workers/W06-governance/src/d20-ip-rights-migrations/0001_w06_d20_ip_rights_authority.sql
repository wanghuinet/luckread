-- D20 W06 IP rights authority: local PostgreSQL 18 rehearsal only.
-- This migration is intentionally excluded from the reviewed D1-03 shared remote-apply scope.
-- W03 content, W08 Creator representation, D03 Organization and W07 commerce IDs remain opaque references.
BEGIN;
CREATE TABLE ip_rights_records (
  ip_id TEXT PRIMARY KEY NOT NULL,
  ip_type TEXT NOT NULL CHECK (ip_type IN ('PERSONAL_BRAND','CHARACTER','STORY','NOVEL','COMIC','GAME','VIDEO','SHOW','MUSIC','FRANCHISE')),
  state TEXT NOT NULL CHECK (state IN ('DRAFT','ACTIVE','RESTRICTED','DISPUTED','SUSPENDED','ARCHIVED','CLOSED')),
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array' AND jsonb_array_length(evidence_refs_json)>0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_ip_rights_records_state_updated ON ip_rights_records(state,updated_at DESC,ip_id);

CREATE TABLE ip_ownership_records (
  ownership_id TEXT PRIMARY KEY NOT NULL,
  ip_id TEXT NOT NULL,
  beneficiary_ref TEXT NOT NULL,
  beneficiary_type TEXT NOT NULL CHECK (beneficiary_type IN ('CREATOR','ORGANIZATION','CONTRIBUTOR')),
  ownership_bps INTEGER NOT NULL CHECK (ownership_bps BETWEEN 1 AND 10000),
  state TEXT NOT NULL CHECK (state IN ('PENDING','ACTIVE','INACTIVE','DISPUTED','REVOKED','EXPIRED')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  evidence_ref TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_to IS NULL OR effective_to>effective_from)
);
CREATE INDEX ix_ip_ownership_ip_state_effective ON ip_ownership_records(ip_id,state,effective_from,effective_to);
CREATE INDEX ix_ip_ownership_beneficiary_state ON ip_ownership_records(beneficiary_ref,state,updated_at DESC);

CREATE TABLE ip_commercial_licenses (
  license_id TEXT PRIMARY KEY NOT NULL,
  ip_id TEXT NOT NULL,
  licensor_ref TEXT NOT NULL,
  licensee_ref TEXT NOT NULL,
  contract_ref TEXT NOT NULL,
  agreement_version TEXT NOT NULL,
  scope_json JSONB NOT NULL CHECK (jsonb_typeof(scope_json)='object'),
  state TEXT NOT NULL CHECK (state IN ('PENDING','ACTIVE','EXPIRED','REVOKED','TERMINATED','DISPUTED')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array' AND jsonb_array_length(evidence_refs_json)>0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_to IS NULL OR effective_to>effective_from)
);
CREATE INDEX ix_ip_commercial_licenses_scope_state ON ip_commercial_licenses(ip_id,state,effective_from,effective_to);
CREATE INDEX ix_ip_commercial_licenses_agreement_version ON ip_commercial_licenses(ip_id,contract_ref,agreement_version,version DESC);

CREATE TABLE ip_revenue_allocation_rules (
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL CHECK (rule_version>0),
  ip_id TEXT NOT NULL,
  license_id TEXT NOT NULL,
  agreement_version TEXT NOT NULL,
  beneficiary_ref TEXT NOT NULL,
  beneficiary_type TEXT NOT NULL CHECK (beneficiary_type IN ('CREATOR','IP_OWNER','FOUNDER','ORGANIZATION','CONTRIBUTOR','PLATFORM','AGENCY','MCN','DISTRIBUTOR','PARTNER')),
  rule_kind TEXT NOT NULL CHECK (rule_kind IN ('ROYALTY','REVENUE_SHARE','COMMISSION')),
  basis TEXT NOT NULL,
  share_bps INTEGER NOT NULL CHECK (share_bps BETWEEN 0 AND 10000),
  state TEXT NOT NULL CHECK (state IN ('PENDING','ACTIVE','DISPUTED','REVOKED','EXPIRED')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  evidence_ref TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(rule_id,rule_version),
  CHECK (effective_to IS NULL OR effective_to>effective_from)
);
CREATE INDEX ix_ip_allocation_rules_license_state ON ip_revenue_allocation_rules(license_id,state,effective_from,effective_to);
CREATE INDEX ix_ip_allocation_rules_beneficiary ON ip_revenue_allocation_rules(beneficiary_ref,state,updated_at DESC);

CREATE TABLE ip_rights_disputes (
  dispute_id TEXT PRIMARY KEY NOT NULL,
  ip_id TEXT NOT NULL,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('IP','OWNERSHIP','LICENSE','ALLOCATION_RULE')),
  subject_ref TEXT NOT NULL,
  previous_state TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN','UNDER_REVIEW','EVIDENCE_REQUIRED','RESOLVED','REJECTED','ESCALATED')),
  reason_code TEXT NOT NULL,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array' AND jsonb_array_length(evidence_refs_json)>0),
  opened_by TEXT NOT NULL,
  resolved_by TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_ip_rights_disputes_open ON ip_rights_disputes(ip_id,status,created_at DESC);

CREATE TABLE ip_rights_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  ip_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('IP','OWNERSHIP','LICENSE','ALLOCATION_RULE','DISPUTE')),
  entity_ref TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('IP_CREATED','IP_ACTIVATED','OWNERSHIP_RECORDED','OWNERSHIP_ACTIVATED','LICENSE_RECORDED','LICENSE_ACTIVATED','ALLOCATION_RULE_RECORDED','ALLOCATION_RULE_ACTIVATED','DISPUTE_OPENED','DISPUTE_RESOLVED')),
  actor_ref TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version>0),
  reason_code TEXT NOT NULL,
  evidence_ref TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_ip_rights_events_history ON ip_rights_events(ip_id,occurred_at,event_id);

CREATE FUNCTION w06_ip_rights_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'IP rights events are append-only' USING ERRCODE='23514'; END;
$$;
CREATE TRIGGER ip_rights_events_no_update BEFORE UPDATE ON ip_rights_events
 FOR EACH ROW EXECUTE FUNCTION w06_ip_rights_events_immutable();
CREATE TRIGGER ip_rights_events_no_delete BEFORE DELETE ON ip_rights_events
 FOR EACH ROW EXECUTE FUNCTION w06_ip_rights_events_immutable();

COMMENT ON TABLE ip_rights_records IS 'W06-owned IP identity and commercial rights state; D03 Organization and W08 Creator references remain opaque.';
COMMENT ON TABLE ip_ownership_records IS 'Effective-dated, evidence-backed IP ownership shares. Creator, author, founder and owner are distinct roles.';
COMMENT ON TABLE ip_commercial_licenses IS 'Versioned IP license with explicit territory, channel, work/use scope and effective dates.';
COMMENT ON TABLE ip_revenue_allocation_rules IS 'Versioned royalty, revenue-share and commission rules; W07 computes immutable financial snapshots.';
COMMENT ON TABLE ip_rights_disputes IS 'IP, ownership, license and allocation disputes that block commercial authorization while open.';
COMMENT ON TABLE ip_rights_events IS 'Append-only W06 IP rights lifecycle evidence.';
COMMIT;
