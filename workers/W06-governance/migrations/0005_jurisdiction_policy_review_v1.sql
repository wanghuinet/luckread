-- W06 jurisdiction-policy review persistence source (D1/SQLite semantics only).
-- Translate semantics via the admitted PostgreSQL artifact; never execute on Neon.
CREATE TABLE IF NOT EXISTS jurisdiction_policy_review_requests (
  review_request_id TEXT NOT NULL PRIMARY KEY,
  policy_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL CHECK (policy_version >= 1),
  market_code TEXT NOT NULL CHECK (length(market_code) BETWEEN 2 AND 11),
  product_type TEXT NOT NULL CHECK (product_type IN ('PAID_ARTICLE','PAID_VIDEO','MEMBERSHIP','SUBSCRIPTION')),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('INITIAL','RENEWAL','UPGRADE','DOWNGRADE','REFUND','DISPUTE')),
  policy_hash TEXT NOT NULL CHECK (length(policy_hash) = 64),
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','NEEDS_INFORMATION','APPROVED','REJECTED','REVOKED')),
  evidence_refs_json TEXT NOT NULL CHECK (json_valid(evidence_refs_json) AND json_type(evidence_refs_json)='array'),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (policy_id, policy_version)
);
CREATE INDEX IF NOT EXISTS ix_jurisdiction_policy_review_queue
  ON jurisdiction_policy_review_requests(status, created_at, review_request_id);

CREATE TABLE IF NOT EXISTS jurisdiction_policy_review_decisions (
  decision_id TEXT NOT NULL PRIMARY KEY,
  review_request_id TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  policy_version INTEGER NOT NULL CHECK (policy_version >= 1),
  market_code TEXT NOT NULL,
  product_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  policy_hash TEXT NOT NULL CHECK (length(policy_hash) = 64),
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reviewer_scope TEXT NOT NULL CHECK (reviewer_scope='platform'),
  reason_code TEXT NOT NULL,
  evidence_refs_json TEXT NOT NULL CHECK (json_valid(evidence_refs_json) AND json_type(evidence_refs_json)='array'),
  effective_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (review_request_id, decision_id)
);
CREATE INDEX IF NOT EXISTS ix_jurisdiction_policy_review_decisions_latest
  ON jurisdiction_policy_review_decisions(review_request_id, created_at DESC, decision_id DESC);

CREATE TABLE IF NOT EXISTS jurisdiction_policy_review_idempotency (
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL CHECK (length(request_hash) = 64),
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (reviewer_user_id, review_request_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ix_jurisdiction_policy_review_idempotency_expiry
  ON jurisdiction_policy_review_idempotency(expires_at);

CREATE TRIGGER IF NOT EXISTS jurisdiction_policy_review_decisions_no_update
BEFORE UPDATE ON jurisdiction_policy_review_decisions
BEGIN SELECT RAISE(ABORT, 'jurisdiction policy review decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS jurisdiction_policy_review_decisions_no_delete
BEFORE DELETE ON jurisdiction_policy_review_decisions
BEGIN SELECT RAISE(ABORT, 'jurisdiction policy review decisions are retained'); END;
