-- W07 gift membership runtime persistence.
-- This migration is intentionally additive; D1-04 order/payment facts remain owned elsewhere.
BEGIN;

CREATE TABLE membership_gifts (
  gift_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  purchaser_id TEXT NOT NULL,
  recipient_id TEXT,
  recipient_email_digest TEXT,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version > 0),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('CREATOR','COMMUNITY','PLATFORM')),
  owner_id TEXT NOT NULL,
  entitlement_key TEXT NOT NULL,
  resource_scope_type TEXT NOT NULL CHECK (resource_scope_type IN ('GLOBAL','CREATOR','CONTENT','COLLECTION')),
  resource_scope_id TEXT NOT NULL,
  duration_days INTEGER NOT NULL CHECK (duration_days BETWEEN 1 AND 3650),
  status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT','READY','CLAIMED','EXPIRED','REVOKED','REFUND_PENDING','REFUNDED')),
  claim_token_digest TEXT UNIQUE,
  claim_expires_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  grant_id TEXT UNIQUE,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK ((status = 'CLAIMED' AND recipient_id IS NOT NULL AND claimed_at IS NOT NULL AND grant_id IS NOT NULL)
      OR status <> 'CLAIMED'),
  CHECK ((status IN ('READY','CLAIMED') AND claim_token_digest IS NOT NULL AND claim_expires_at IS NOT NULL)
      OR status NOT IN ('READY','CLAIMED'))
);
CREATE INDEX ix_membership_gifts_purchaser_created ON membership_gifts(purchaser_id, created_at DESC);
CREATE INDEX ix_membership_gifts_recipient_status ON membership_gifts(recipient_id, status, created_at DESC);
CREATE INDEX ix_membership_gifts_expiry ON membership_gifts(status, claim_expires_at) WHERE status='READY';

CREATE TABLE membership_gift_events (
  event_id TEXT PRIMARY KEY,
  gift_id TEXT NOT NULL REFERENCES membership_gifts(gift_id) ON DELETE RESTRICT,
  gift_version BIGINT NOT NULL CHECK (gift_version > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('CREATED','PAYMENT_CONFIRMED','TOKEN_ROTATED','CLAIMED','EXPIRED','REFUND_REQUESTED','REFUNDED','GRANT_ISSUED')),
  actor_id TEXT,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(gift_id, idempotency_key),
  UNIQUE(gift_id, gift_version)
);
CREATE INDEX ix_membership_gift_events_created ON membership_gift_events(gift_id, created_at);

CREATE TABLE membership_gift_grant_outbox (
  outbox_id TEXT PRIMARY KEY,
  gift_id TEXT NOT NULL UNIQUE REFERENCES membership_gifts(gift_id) ON DELETE RESTRICT,
  grant_id TEXT NOT NULL UNIQUE,
  payload_json JSONB NOT NULL CHECK (jsonb_typeof(payload_json)='object'),
  state TEXT NOT NULL CHECK (state IN ('PENDING','PROCESSING','DELIVERED','DEAD')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TIMESTAMPTZ NOT NULL,
  locked_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_membership_gift_grant_outbox_pending ON membership_gift_grant_outbox(state, available_at, created_at)
  WHERE state IN ('PENDING','PROCESSING');

CREATE FUNCTION w07_reject_membership_gift_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'membership gift events are immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER membership_gift_events_immutable_update
BEFORE UPDATE OR DELETE ON membership_gift_events
FOR EACH ROW EXECUTE FUNCTION w07_reject_membership_gift_event_mutation();
COMMIT;
