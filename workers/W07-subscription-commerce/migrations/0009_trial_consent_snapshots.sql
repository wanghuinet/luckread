-- D1-01 only: immutable trial disclosure snapshots and explicit conversion consent.
CREATE TABLE IF NOT EXISTS membership_trial_consent_snapshots (
  consent_id TEXT PRIMARY KEY NOT NULL,
  subscriber_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL,
  trial_period_days INTEGER NOT NULL CHECK (trial_period_days BETWEEN 1 AND 30),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('MONTHLY', 'YEARLY')),
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  buyer_market_code TEXT NOT NULL,
  market_admission_json TEXT NOT NULL CHECK (json_valid(market_admission_json) AND json_type(market_admission_json) = 'object'),
  buyer_market_evidence_json TEXT NOT NULL CHECK (json_valid(buyer_market_evidence_json) AND json_type(buyer_market_evidence_json) = 'object'),
  trial_started_at TEXT NOT NULL,
  trial_ends_at TEXT NOT NULL,
  terms_hash TEXT NOT NULL CHECK (length(terms_hash) = 64),
  terms_json TEXT NOT NULL,
  presented_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (length(idempotency_key_hash) = 64),
  UNIQUE (subscriber_id, idempotency_key_hash)
);

CREATE INDEX IF NOT EXISTS ix_trial_consent_snapshots_subscriber_expiry
  ON membership_trial_consent_snapshots (subscriber_id, expires_at);

CREATE TABLE IF NOT EXISTS membership_trial_consent_acceptances (
  acceptance_id TEXT PRIMARY KEY NOT NULL,
  consent_id TEXT NOT NULL REFERENCES membership_trial_consent_snapshots(consent_id) ON DELETE RESTRICT,
  subscriber_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  w06_audit_event_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  terms_hash TEXT NOT NULL CHECK (length(terms_hash) = 64),
  accepted_at TEXT NOT NULL,
  request_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (length(idempotency_key_hash) = 64),
  UNIQUE (subscriber_id, idempotency_key_hash),
  UNIQUE (consent_id),
  UNIQUE (subscription_id),
  UNIQUE (w06_audit_event_id)
);

CREATE INDEX IF NOT EXISTS ix_trial_consent_acceptances_subscriber
  ON membership_trial_consent_acceptances (subscriber_id, accepted_at);

CREATE TRIGGER IF NOT EXISTS membership_trial_consent_snapshots_immutable_update
BEFORE UPDATE ON membership_trial_consent_snapshots
BEGIN
  SELECT RAISE(ABORT, 'trial consent snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS membership_trial_consent_snapshots_immutable_delete
BEFORE DELETE ON membership_trial_consent_snapshots
BEGIN
  SELECT RAISE(ABORT, 'trial consent snapshots are retained');
END;

CREATE TRIGGER IF NOT EXISTS membership_trial_consent_acceptances_immutable_update
BEFORE UPDATE ON membership_trial_consent_acceptances
BEGIN
  SELECT RAISE(ABORT, 'trial consent acceptances are immutable');
END;

CREATE TRIGGER IF NOT EXISTS membership_trial_consent_acceptances_immutable_delete
BEFORE DELETE ON membership_trial_consent_acceptances
BEGIN
  SELECT RAISE(ABORT, 'trial consent acceptances are retained');
END;
