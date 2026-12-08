-- W07 owns paid group-seat inventory and immutable commercial lifecycle facts.
-- W08 remains the sole authority for Group Workspace members and permissions.
BEGIN;

CREATE TABLE group_seat_pools (
  pool_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  order_line_id TEXT NOT NULL UNIQUE,
  group_workspace_id TEXT NOT NULL,
  purchaser_user_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_version INTEGER NOT NULL CHECK (plan_version > 0),
  billing_interval TEXT NOT NULL CHECK (billing_interval IN ('MONTHLY','YEARLY')),
  seat_count INTEGER NOT NULL CHECK (seat_count BETWEEN 1 AND 500),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  unit_amount_minor BIGINT NOT NULL CHECK (unit_amount_minor > 0),
  total_amount_minor BIGINT NOT NULL CHECK (total_amount_minor = unit_amount_minor * seat_count),
  payment_id TEXT NOT NULL UNIQUE,
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > effective_at),
  state TEXT NOT NULL CHECK (state IN ('ACTIVE','REFUND_PENDING','REFUNDED','EXPIRED','SUSPENDED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_group_seat_pools_workspace_state
  ON group_seat_pools(group_workspace_id,state,expires_at);
CREATE INDEX ix_group_seat_pools_purchaser_created
  ON group_seat_pools(purchaser_user_id,created_at DESC);

CREATE TABLE group_seat_slots (
  seat_id TEXT PRIMARY KEY,
  pool_id TEXT NOT NULL REFERENCES group_seat_pools(pool_id) ON DELETE RESTRICT,
  slot_number INTEGER NOT NULL CHECK (slot_number BETWEEN 1 AND 500),
  state TEXT NOT NULL CHECK (state IN ('AVAILABLE','ASSIGNED','REVOKED')),
  w08_membership_id TEXT,
  beneficiary_user_id TEXT,
  entitlement_grant_id TEXT,
  assigned_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE(pool_id,slot_number),
  CHECK (
    (state='AVAILABLE' AND w08_membership_id IS NULL AND beneficiary_user_id IS NULL AND entitlement_grant_id IS NULL AND assigned_at IS NULL AND revoked_at IS NULL)
    OR (state='ASSIGNED' AND w08_membership_id IS NOT NULL AND beneficiary_user_id IS NOT NULL AND entitlement_grant_id IS NOT NULL AND assigned_at IS NOT NULL AND revoked_at IS NULL)
    OR (state='REVOKED' AND revoked_at IS NOT NULL)
  )
);
CREATE UNIQUE INDEX uq_group_seat_active_beneficiary
  ON group_seat_slots(pool_id,beneficiary_user_id)
  WHERE state='ASSIGNED';
CREATE UNIQUE INDEX uq_group_seat_w08_membership
  ON group_seat_slots(w08_membership_id)
  WHERE w08_membership_id IS NOT NULL;

CREATE TABLE group_seat_pool_events (
  event_id TEXT PRIMARY KEY,
  pool_id TEXT NOT NULL REFERENCES group_seat_pools(pool_id) ON DELETE RESTRICT,
  seat_id TEXT REFERENCES group_seat_slots(seat_id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('PURCHASE_CONFIRMED','SEAT_ASSIGNED','SEAT_REVOKED','REFUND_REQUESTED','REFUNDED','EXPIRED','SUSPENDED','REACTIVATED')),
  actor_id TEXT,
  beneficiary_user_id TEXT,
  payment_id TEXT,
  idempotency_key TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload_json)='object'),
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE(pool_id,idempotency_key)
);
CREATE INDEX ix_group_seat_pool_events_pool_created
  ON group_seat_pool_events(pool_id,created_at);

CREATE FUNCTION w07_reject_group_seat_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'group seat pool events are immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER group_seat_pool_events_immutable
BEFORE UPDATE OR DELETE ON group_seat_pool_events
FOR EACH ROW EXECUTE FUNCTION w07_reject_group_seat_event_mutation();

COMMIT;
