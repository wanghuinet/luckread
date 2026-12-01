-- W06 merchant-market review persistence source (D1/SQLite semantics only).
-- Translate via the admitted PostgreSQL artifact; never execute this source on Neon.
CREATE TABLE IF NOT EXISTS merchant_market_review_requests (
  review_request_id TEXT NOT NULL PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  market_code TEXT NOT NULL CHECK (length(market_code) BETWEEN 2 AND 11 AND substr(market_code,1,2) GLOB '[A-Z][A-Z]' AND (length(market_code)=2 OR (substr(market_code,3,1)='-' AND length(substr(market_code,4)) BETWEEN 1 AND 8 AND substr(market_code,4) NOT GLOB '*[^A-Z0-9]*'))),
  association_version INTEGER NOT NULL CHECK (association_version >= 1),
  declaration_version INTEGER NOT NULL CHECK (declaration_version >= 1),
  policy_version TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','NEEDS_INFORMATION','WITHDRAWN','REVOKED')),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_refs_json) AND json_type(evidence_refs_json)='array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (merchant_id, creator_id, market_code, declaration_version)
);
CREATE INDEX IF NOT EXISTS ix_merchant_market_review_requests_queue
  ON merchant_market_review_requests(status, created_at, review_request_id);
CREATE TABLE IF NOT EXISTS merchant_market_review_decisions (
  decision_id TEXT NOT NULL PRIMARY KEY,
  review_request_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  market_code TEXT NOT NULL CHECK (length(market_code) BETWEEN 2 AND 11 AND substr(market_code,1,2) GLOB '[A-Z][A-Z]' AND (length(market_code)=2 OR (substr(market_code,3,1)='-' AND length(substr(market_code,4)) BETWEEN 1 AND 8 AND substr(market_code,4) NOT GLOB '*[^A-Z0-9]*'))),
  association_version INTEGER NOT NULL CHECK (association_version >= 1),
  declaration_version INTEGER NOT NULL CHECK (declaration_version >= 1),
  policy_version TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reviewer_scope TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  evidence_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_refs_json) AND json_type(evidence_refs_json)='array'),
  effective_at TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at),
  UNIQUE (review_request_id, decision_id)
);
CREATE INDEX IF NOT EXISTS ix_merchant_market_review_decisions_subject
  ON merchant_market_review_decisions(merchant_id, creator_id, market_code, declaration_version, created_at);
CREATE TABLE IF NOT EXISTS merchant_market_review_idempotency (
  id TEXT NOT NULL PRIMARY KEY,
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  response_status INTEGER NOT NULL CHECK (response_status BETWEEN 100 AND 599),
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE (reviewer_user_id, review_request_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ix_merchant_market_review_idempotency_expiry
  ON merchant_market_review_idempotency(expires_at);
CREATE TRIGGER IF NOT EXISTS merchant_market_review_decisions_no_update
BEFORE UPDATE ON merchant_market_review_decisions
BEGIN SELECT RAISE(ABORT, 'merchant market review decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS merchant_market_review_decisions_no_delete
BEFORE DELETE ON merchant_market_review_decisions
BEGIN SELECT RAISE(ABORT, 'merchant market review decisions are retained'); END;
