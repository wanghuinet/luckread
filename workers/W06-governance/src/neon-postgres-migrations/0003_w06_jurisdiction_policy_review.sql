-- NEON_D1_03_W06_JURISDICTION_POLICY_REVIEW_SCHEMA_V1
-- Target: luckread_governance (D1-03), PostgreSQL 18; logical owner W06.
-- Policy content remains W07-owned. W06 stores review references and append-only decisions only.
-- Generated PostgreSQL target artifact from the W06 jurisdiction-policy review source contract.
-- Local PostgreSQL 18 rehearsal required before shared manifest admission.
CREATE TABLE jurisdiction_policy_review_requests (
  review_request_id TEXT PRIMARY KEY NOT NULL,
  policy_id TEXT NOT NULL,
  policy_version BIGINT NOT NULL CHECK (policy_version >= 1),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('PAID_ARTICLE','PAID_VIDEO','MEMBERSHIP','SUBSCRIPTION')),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('INITIAL','RENEWAL','UPGRADE','DOWNGRADE','REFUND','DISPUTE')),
  policy_hash TEXT NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}$'),
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','NEEDS_INFORMATION','APPROVED','REJECTED','REVOKED')),
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (policy_id, policy_version)
);
CREATE INDEX ix_jurisdiction_policy_review_queue
  ON jurisdiction_policy_review_requests(status, created_at, review_request_id);

CREATE TABLE jurisdiction_policy_review_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  review_request_id TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  policy_version BIGINT NOT NULL CHECK (policy_version >= 1),
  market_code TEXT NOT NULL,
  product_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  policy_hash TEXT NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}$'),
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reviewer_scope TEXT NOT NULL CHECK (reviewer_scope='platform'),
  reason_code TEXT NOT NULL,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array'),
  effective_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (review_request_id, decision_id)
);
CREATE INDEX ix_jurisdiction_policy_review_decisions_latest
  ON jurisdiction_policy_review_decisions(review_request_id, created_at DESC, decision_id DESC);

CREATE TABLE jurisdiction_policy_review_idempotency (
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  response_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (reviewer_user_id, review_request_id, idempotency_key)
);
CREATE INDEX ix_jurisdiction_policy_review_idempotency_expiry
  ON jurisdiction_policy_review_idempotency(expires_at);

CREATE FUNCTION w06_jurisdiction_policy_review_decision_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy review decisions are append-only'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_review_decisions_no_update
BEFORE UPDATE ON jurisdiction_policy_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_jurisdiction_policy_review_decision_immutable();
CREATE TRIGGER jurisdiction_policy_review_decisions_no_delete
BEFORE DELETE ON jurisdiction_policy_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_jurisdiction_policy_review_decision_immutable();

COMMENT ON TABLE jurisdiction_policy_review_requests IS 'W06-owned review workflow referencing immutable W07 policy versions; no policy content is copied.';
COMMENT ON TABLE jurisdiction_policy_review_decisions IS 'W06 append-only legal/tax/provider policy review decision ledger.';
COMMENT ON TABLE jurisdiction_policy_review_idempotency IS 'W06 policy review decision idempotency records.';
