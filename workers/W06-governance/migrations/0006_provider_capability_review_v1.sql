-- W06 provider capability review source migration (SQLite/D1 lineage only).
-- W06 is the independent review authority; W07 remains the provider/market registry authority.
CREATE TABLE IF NOT EXISTS provider_capability_review_requests (
  review_request_id TEXT PRIMARY KEY NOT NULL,
  provider_id TEXT NOT NULL,
  capability_type TEXT NOT NULL CHECK (capability_type IN ('TAX_CALCULATION','TAX_INVOICING','PAYMENT_PROCESSING')),
  market_code TEXT NOT NULL,
  provider_reference TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','NEEDS_INFORMATION','APPROVED','REJECTED','REVOKED')),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(provider_id, capability_type, market_code, provider_reference)
);
CREATE TABLE IF NOT EXISTS provider_capability_review_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  review_request_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  capability_type TEXT NOT NULL,
  market_code TEXT NOT NULL,
  provider_reference TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED')),
  reviewer_user_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  effective_at TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(review_request_id, decision_id)
);
CREATE TABLE IF NOT EXISTS provider_capability_review_idempotency (
  reviewer_user_id TEXT NOT NULL,
  review_request_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY(reviewer_user_id, review_request_id, idempotency_key)
);
