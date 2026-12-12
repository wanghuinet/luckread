-- W08 D20 Creator-MCN representation authority. Schema-only staged migration; no production execution implied.
BEGIN;
CREATE TABLE creator_representations (
  representation_id TEXT PRIMARY KEY NOT NULL,
  creator_id TEXT NOT NULL,
  organization_ref TEXT NOT NULL,
  representation_type TEXT NOT NULL CHECK (representation_type IN ('MCN','AGENT','STUDIO','ORGANIZATION')),
  contract_ref TEXT NOT NULL,
  contract_version TEXT NOT NULL CHECK (length(contract_version) BETWEEN 1 AND 64),
  scope_json JSONB NOT NULL CHECK (jsonb_typeof(scope_json)='object'),
  evidence_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','ACTIVE','EXPIRED','TERMINATED','DISPUTED')),
  effective_from TIMESTAMPTZ NOT NULL,
  effective_to TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by TEXT NOT NULL,
  activated_by TEXT,
  terminated_by TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX creator_representations_creator_effective_idx
 ON creator_representations (creator_id,status,effective_from,effective_to);
CREATE INDEX creator_representations_org_status_idx
 ON creator_representations (organization_ref,status,updated_at DESC);
CREATE TABLE creator_representation_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  representation_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('CREATED','ACTIVATED','TERMINATED','EXPIRED','DISPUTED','DISPUTE_RESOLVED')),
  actor_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  reason TEXT NOT NULL,
  evidence_ref TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX creator_representation_events_history_idx
 ON creator_representation_events (representation_id,version,occurred_at);
CREATE FUNCTION creator_representation_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'creator representation events are append-only' USING ERRCODE='23514'; END;
$$;
CREATE TRIGGER creator_representation_events_no_update BEFORE UPDATE ON creator_representation_events
 FOR EACH ROW EXECUTE FUNCTION creator_representation_events_immutable();
CREATE TRIGGER creator_representation_events_no_delete BEFORE DELETE ON creator_representation_events
 FOR EACH ROW EXECUTE FUNCTION creator_representation_events_immutable();
COMMIT;
