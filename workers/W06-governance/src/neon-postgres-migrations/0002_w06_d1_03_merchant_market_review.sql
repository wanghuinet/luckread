-- NEON_D1_03_W06_MERCHANT_MARKET_REVIEW_V1
-- Additive W06-owned schema. Separate from content moderation cases/decisions/outbox.
-- Generated/checked as a dedicated manifest entry; local PostgreSQL 18 rehearsal required.
CREATE TABLE merchant_market_review_requests (
  review_request_id TEXT PRIMARY KEY NOT NULL,
  merchant_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  association_version BIGINT NOT NULL CHECK (association_version >= 1),
  declaration_version BIGINT NOT NULL CHECK (declaration_version >= 1),
  policy_version TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','NEEDS_INFORMATION','WITHDRAWN')),
  evidence_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_refs_json) = 'array'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (merchant_id, creator_id, market_code, declaration_version)
);
CREATE INDEX ix_merchant_market_review_requests_queue ON merchant_market_review_requests(status, created_at, review_request_id);
CREATE TABLE merchant_market_review_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  review_request_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  association_version BIGINT NOT NULL CHECK (association_version >= 1),
  declaration_version BIGINT NOT NULL CHECK (declaration_version >= 1),
  policy_version TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reviewer_scope TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  evidence_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_refs_json) = 'array'),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at),
  UNIQUE (review_request_id, decision_id)
);
CREATE INDEX ix_merchant_market_review_decisions_subject ON merchant_market_review_decisions(merchant_id, creator_id, market_code, declaration_version, created_at);
CREATE TABLE merchant_market_review_idempotency (
  id TEXT PRIMARY KEY NOT NULL,
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  response_status INTEGER NOT NULL CHECK (response_status BETWEEN 100 AND 599),
  response_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (reviewer_user_id, review_request_id, idempotency_key)
);
CREATE INDEX ix_merchant_market_review_idempotency_expiry ON merchant_market_review_idempotency(expires_at);
COMMENT ON TABLE merchant_market_review_requests IS 'W06-owned merchant market review request; opaque merchant/creator references; no cross-domain foreign keys.';
COMMENT ON TABLE merchant_market_review_decisions IS 'W06-owned market review decisions. Reviewer authorization and applicant self-review prohibition are enforced by W06 runtime before insert.';
COMMENT ON TABLE merchant_market_review_idempotency IS 'W06-owned idempotency records for market review decisions.';
