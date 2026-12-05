-- D1-01 W07 coupon definitions, immutable versions, capacity counters and reservation saga.
-- Coupon code plaintext is never persisted. Only SHA-256 code digests are stored.
CREATE TABLE IF NOT EXISTS coupon_definitions (
  coupon_id TEXT PRIMARY KEY NOT NULL,
  code_digest TEXT NOT NULL UNIQUE CHECK (length(code_digest) = 64 AND code_digest NOT GLOB '*[^a-f0-9]*'),
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL,
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
  version INTEGER NOT NULL CHECK (version > 0),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coupon_versions (
  coupon_id TEXT NOT NULL REFERENCES coupon_definitions(coupon_id) ON DELETE RESTRICT,
  coupon_version INTEGER NOT NULL CHECK (coupon_version > 0),
  creator_id TEXT,
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  scope_ref TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  fixed_amount_minor INTEGER,
  percentage_basis_points INTEGER,
  minimum_subtotal_minor INTEGER NOT NULL CHECK (minimum_subtotal_minor >= 0),
  maximum_redemptions INTEGER CHECK (maximum_redemptions IS NULL OR maximum_redemptions > 0),
  per_buyer_limit INTEGER NOT NULL CHECK (per_buyer_limit > 0),
  eligible_buyer_rules_json TEXT NOT NULL,
  refund_policy TEXT NOT NULL CHECK (refund_policy IN ('NO_RESTORE')),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  CHECK (ends_at > starts_at),
  CHECK ((discount_method = 'FIXED_AMOUNT' AND fixed_amount_minor IS NOT NULL AND fixed_amount_minor > 0 AND percentage_basis_points IS NULL)
      OR (discount_method = 'PERCENT_BPS' AND percentage_basis_points IS NOT NULL AND percentage_basis_points BETWEEN 1 AND 9999 AND fixed_amount_minor IS NULL))
);

CREATE TRIGGER IF NOT EXISTS coupon_definitions_update_guard
BEFORE UPDATE ON coupon_definitions
WHEN NEW.coupon_id IS NOT OLD.coupon_id
  OR NEW.code_digest IS NOT OLD.code_digest
  OR NEW.issuer_type IS NOT OLD.issuer_type
  OR NEW.issuer_id IS NOT OLD.issuer_id
  OR NEW.created_by IS NOT OLD.created_by
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'coupon code and issuer identity are immutable'); END;

CREATE TRIGGER IF NOT EXISTS coupon_definitions_retained
BEFORE DELETE ON coupon_definitions BEGIN SELECT RAISE(ABORT, 'coupon definitions are retained'); END;

CREATE INDEX IF NOT EXISTS ix_coupon_versions_scope ON coupon_versions(product_type, scope_ref, coupon_id, coupon_version);

CREATE TABLE IF NOT EXISTS coupon_capacity_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS coupon_buyer_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  buyer_id TEXT NOT NULL,
  reserved_count INTEGER NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count INTEGER NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version, buyer_id),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS coupon_reservations (
  reservation_id TEXT PRIMARY KEY NOT NULL,
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL,
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  buyer_id TEXT NOT NULL,
  idempotency_key_hash TEXT NOT NULL CHECK (length(idempotency_key_hash) = 64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  item_ref TEXT NOT NULL,
  item_version TEXT NOT NULL,
  market_code TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  subtotal_minor INTEGER NOT NULL CHECK (subtotal_minor > 0),
  discount_minor INTEGER NOT NULL CHECK (discount_minor > 0 AND discount_minor < subtotal_minor),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED')),
  order_id TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  redeemed_at TEXT,
  released_at TEXT,
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT,
  UNIQUE (buyer_id, idempotency_key_hash),
  CHECK ((state = 'RESERVED' AND order_id IS NULL) OR (state <> 'RESERVED' AND order_id IS NOT NULL))
);

CREATE TRIGGER IF NOT EXISTS coupon_reservations_update_guard
BEFORE UPDATE ON coupon_reservations
WHEN NEW.reservation_id IS NOT OLD.reservation_id
  OR NEW.coupon_id IS NOT OLD.coupon_id
  OR NEW.coupon_version IS NOT OLD.coupon_version
  OR NEW.issuer_type IS NOT OLD.issuer_type
  OR NEW.issuer_id IS NOT OLD.issuer_id
  OR NEW.discount_method IS NOT OLD.discount_method
  OR NEW.discount_value IS NOT OLD.discount_value
  OR NEW.refund_policy IS NOT OLD.refund_policy
  OR NEW.buyer_id IS NOT OLD.buyer_id
  OR NEW.idempotency_key_hash IS NOT OLD.idempotency_key_hash
  OR NEW.request_fingerprint IS NOT OLD.request_fingerprint
  OR NEW.product_type IS NOT OLD.product_type
  OR NEW.item_ref IS NOT OLD.item_ref
  OR NEW.item_version IS NOT OLD.item_version
  OR NEW.market_code IS NOT OLD.market_code
  OR NEW.currency IS NOT OLD.currency
  OR NEW.subtotal_minor IS NOT OLD.subtotal_minor
  OR NEW.discount_minor IS NOT OLD.discount_minor
  OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.order_id IS NOT NULL AND NEW.order_id IS NOT OLD.order_id)
  OR (OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND NOT (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED'))
  OR (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS NOT OLD.redeemed_at)
  OR (OLD.released_at IS NOT NULL AND NEW.released_at IS NOT OLD.released_at)
  OR (NEW.redeemed_at IS NOT OLD.redeemed_at AND NEW.state <> 'REDEEMED')
  OR (NEW.released_at IS NOT OLD.released_at AND NEW.state <> 'RELEASED')
  OR NEW.version <> OLD.version + 1
  OR (NEW.state <> OLD.state AND NOT (
    (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED')
    OR (OLD.state = 'ORDER_ATTACHED' AND NEW.state IN ('REDEEMED', 'RELEASE_PENDING', 'RELEASED'))
    OR (OLD.state = 'RELEASE_PENDING' AND NEW.state = 'RELEASED')
  ))
BEGIN SELECT RAISE(ABORT, 'coupon reservation snapshot or transition is immutable'); END;

CREATE TRIGGER IF NOT EXISTS coupon_reservations_retained
BEFORE DELETE ON coupon_reservations BEGIN SELECT RAISE(ABORT, 'coupon reservations are retained'); END;

CREATE INDEX IF NOT EXISTS ix_coupon_reservations_coupon_state ON coupon_reservations(coupon_id, coupon_version, state, created_at);
CREATE INDEX IF NOT EXISTS ix_coupon_reservations_buyer_state ON coupon_reservations(buyer_id, state, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS ux_coupon_reservations_order ON coupon_reservations(order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS coupon_operation_receipts (
  event_id TEXT PRIMARY KEY NOT NULL,
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER,
  actor_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED', 'EXPIRED')),
  request_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  w06_audit_event_id TEXT NOT NULL UNIQUE,
  occurred_at TEXT NOT NULL,
  metadata_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_coupon_operation_receipts_coupon_time ON coupon_operation_receipts(coupon_id, occurred_at, event_id);

CREATE TRIGGER IF NOT EXISTS coupon_versions_immutable_update
BEFORE UPDATE ON coupon_versions BEGIN SELECT RAISE(ABORT, 'coupon versions are immutable'); END;
CREATE TRIGGER IF NOT EXISTS coupon_versions_immutable_delete
BEFORE DELETE ON coupon_versions BEGIN SELECT RAISE(ABORT, 'coupon versions are retained'); END;
CREATE TRIGGER IF NOT EXISTS coupon_operation_receipts_immutable_update
BEFORE UPDATE ON coupon_operation_receipts BEGIN SELECT RAISE(ABORT, 'coupon operation receipt is append-only'); END;
CREATE TRIGGER IF NOT EXISTS coupon_operation_receipts_immutable_delete
BEFORE DELETE ON coupon_operation_receipts BEGIN SELECT RAISE(ABORT, 'coupon operation receipt is retained'); END;
