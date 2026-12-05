-- GENERATED FILE. Do not hand-edit.
-- Regenerate with scripts/neon/generate-w07-trial-consent-migration.mjs.
-- Source: migrations/0009_trial_consent_snapshots.sql.
-- Template: scripts/neon/templates/w07-trial-consent-postgres.sql.
-- W07 D1-01 incremental migration: immutable trial terms and acceptance evidence.
BEGIN;

CREATE TABLE membership_trial_consent_snapshots (
  consent_id TEXT PRIMARY KEY NOT NULL,
  subscriber_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version > 0),
  trial_period_days INTEGER NOT NULL CHECK (trial_period_days BETWEEN 1 AND 30),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('MONTHLY', 'YEARLY')),
  price_minor INTEGER NOT NULL CHECK (price_minor BETWEEN 1 AND 2147483647),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  trial_started_at TIMESTAMPTZ NOT NULL,
  trial_ends_at TIMESTAMPTZ NOT NULL,
  terms_hash TEXT NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}$'),
  terms_json TEXT NOT NULL CHECK (length(terms_json) <= 8192 AND jsonb_typeof(terms_json::jsonb) = 'object'),
  presented_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}
  CHECK (expires_at > presented_at)
);
CREATE INDEX ix_trial_consent_snapshots_subscriber_expiry
  ON membership_trial_consent_snapshots (subscriber_id, expires_at);

CREATE TABLE membership_trial_consent_acceptances (
  acceptance_id TEXT PRIMARY KEY NOT NULL,
  consent_id TEXT NOT NULL REFERENCES membership_trial_consent_snapshots(consent_id) ON DELETE RESTRICT,
  subscriber_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  terms_hash TEXT NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ux_trial_consent_acceptances_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CONSTRAINT ux_trial_consent_acceptances_consent UNIQUE (consent_id)
);
CREATE INDEX ix_trial_consent_acceptances_subscriber
  ON membership_trial_consent_acceptances (subscriber_id, accepted_at);

CREATE FUNCTION w07_reject_trial_consent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trial consent evidence is immutable'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER membership_trial_consent_snapshots_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_snapshots
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

CREATE TRIGGER membership_trial_consent_acceptances_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_acceptances
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

COMMIT;
),
  CONSTRAINT ux_trial_consent_snapshots_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CHECK (trial_ends_at > trial_started_at),
  CHECK (expires_at > presented_at)
);
CREATE INDEX ix_trial_consent_snapshots_subscriber_expiry
  ON membership_trial_consent_snapshots (subscriber_id, expires_at);

CREATE TABLE membership_trial_consent_acceptances (
  acceptance_id TEXT PRIMARY KEY NOT NULL,
  consent_id TEXT NOT NULL REFERENCES membership_trial_consent_snapshots(consent_id) ON DELETE RESTRICT,
  subscriber_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  terms_hash TEXT NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}$'),
  accepted_at TIMESTAMPTZ NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ux_trial_consent_acceptances_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CONSTRAINT ux_trial_consent_acceptances_consent UNIQUE (consent_id)
);
CREATE INDEX ix_trial_consent_acceptances_subscriber
  ON membership_trial_consent_acceptances (subscriber_id, accepted_at);

CREATE FUNCTION w07_reject_trial_consent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trial consent evidence is immutable'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER membership_trial_consent_snapshots_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_snapshots
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

CREATE TRIGGER membership_trial_consent_acceptances_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_acceptances
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

COMMIT;
),
  accepted_at TIMESTAMPTZ NOT NULL,
  request_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ux_trial_consent_acceptances_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CONSTRAINT ux_trial_consent_acceptances_consent UNIQUE (consent_id)
);
CREATE INDEX ix_trial_consent_acceptances_subscriber
  ON membership_trial_consent_acceptances (subscriber_id, accepted_at);

CREATE FUNCTION w07_reject_trial_consent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trial consent evidence is immutable'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER membership_trial_consent_snapshots_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_snapshots
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

CREATE TRIGGER membership_trial_consent_acceptances_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_acceptances
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

COMMIT;
),
  CONSTRAINT ux_trial_consent_snapshots_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CHECK (trial_ends_at > trial_started_at),
  CHECK (expires_at > presented_at)
);
CREATE INDEX ix_trial_consent_snapshots_subscriber_expiry
  ON membership_trial_consent_snapshots (subscriber_id, expires_at);

CREATE TABLE membership_trial_consent_acceptances (
  acceptance_id TEXT PRIMARY KEY NOT NULL,
  consent_id TEXT NOT NULL REFERENCES membership_trial_consent_snapshots(consent_id) ON DELETE RESTRICT,
  subscriber_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  terms_hash TEXT NOT NULL CHECK (terms_hash ~ '^[a-f0-9]{64}$'),
  accepted_at TIMESTAMPTZ NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ux_trial_consent_acceptances_subscriber_idempotency UNIQUE (subscriber_id, idempotency_key_hash),
  CONSTRAINT ux_trial_consent_acceptances_consent UNIQUE (consent_id)
);
CREATE INDEX ix_trial_consent_acceptances_subscriber
  ON membership_trial_consent_acceptances (subscriber_id, accepted_at);

CREATE FUNCTION w07_reject_trial_consent_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'trial consent evidence is immutable'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER membership_trial_consent_snapshots_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_snapshots
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

CREATE TRIGGER membership_trial_consent_acceptances_immutable_update
BEFORE UPDATE OR DELETE ON membership_trial_consent_acceptances
FOR EACH ROW EXECUTE FUNCTION w07_reject_trial_consent_mutation();

COMMIT;
