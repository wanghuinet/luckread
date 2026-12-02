-- NEON_D1_03_W06_PROVIDER_CAPABILITY_REVIEW_V1
-- W06 independently reviews provider capability evidence. W07 owns provider/market
-- capability registration and must bind the resulting decision to its qualification.
CREATE TABLE provider_capability_review_requests (
  review_request_id TEXT PRIMARY KEY NOT NULL,
  provider_id TEXT NOT NULL,
  capability_type TEXT NOT NULL CHECK (capability_type IN ('TAX_CALCULATION','TAX_INVOICING','PAYMENT_PROCESSING')),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  provider_reference TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','NEEDS_INFORMATION','APPROVED','REJECTED','REVOKED')),
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE(provider_id, capability_type, market_code, provider_reference)
);
CREATE INDEX ix_provider_capability_review_queue
  ON provider_capability_review_requests(status, created_at, review_request_id);
CREATE TABLE provider_capability_review_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  review_request_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  capability_type TEXT NOT NULL CHECK (capability_type IN ('TAX_CALCULATION','TAX_INVOICING','PAYMENT_PROCESSING')),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  provider_reference TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reviewer_scope TEXT NOT NULL CHECK (reviewer_scope='platform'),
  reason_code TEXT NOT NULL,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array'),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at),
  UNIQUE(review_request_id, decision_id)
);
CREATE INDEX ix_provider_capability_review_decisions_latest
  ON provider_capability_review_decisions(provider_id, capability_type, market_code, provider_reference, created_at DESC, decision_id DESC);
CREATE TABLE provider_capability_review_idempotency (
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  response_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(reviewer_user_id, review_request_id, idempotency_key)
);
CREATE INDEX ix_provider_capability_review_idempotency_expiry
  ON provider_capability_review_idempotency(expires_at);
CREATE FUNCTION w06_provider_capability_review_decision_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'provider capability review decisions are append-only'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER provider_capability_review_decisions_no_update
BEFORE UPDATE ON provider_capability_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_provider_capability_review_decision_immutable();
CREATE TRIGGER provider_capability_review_decisions_no_delete
BEFORE DELETE ON provider_capability_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_provider_capability_review_decision_immutable();
COMMENT ON TABLE provider_capability_review_requests IS 'W06-owned independent review requests for tax and payment service provider capability evidence.';
COMMENT ON TABLE provider_capability_review_decisions IS 'W06 append-only provider capability decision ledger; decisions do not themselves assert live service availability.';
COMMENT ON TABLE provider_capability_review_idempotency IS 'W06 provider capability review decision idempotency records.';
