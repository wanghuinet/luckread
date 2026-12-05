-- GENERATED FILE. Do not hand-edit.
-- Regenerate with scripts/neon/generate-w07-coupons-postgres-migration.mjs.
-- Source: migrations/0010_coupon_definitions_reservations.sql.
-- Template: scripts/neon/templates/w07-coupons-postgres.sql.

-- W07 D1-01 incremental migration: coupon versions and reservation saga state.
BEGIN;

CREATE TABLE coupon_definitions (
  coupon_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(coupon_id) BETWEEN 1 AND 255),
  code_digest TEXT NOT NULL UNIQUE CHECK (code_digest ~ '^[a-f0-9]{64}' AND char_length(code_digest) = 64),
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
  version BIGINT NOT NULL CHECK (version > 0),
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at)
);

CREATE TABLE coupon_versions (
  coupon_id TEXT NOT NULL REFERENCES coupon_definitions(coupon_id) ON DELETE RESTRICT,
  coupon_version INTEGER NOT NULL CHECK (coupon_version > 0),
  creator_id TEXT CHECK (creator_id IS NULL OR char_length(creator_id) BETWEEN 1 AND 256),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  scope_ref TEXT NOT NULL CHECK (char_length(scope_ref) BETWEEN 1 AND 256),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  fixed_amount_minor BIGINT CHECK (fixed_amount_minor IS NULL OR fixed_amount_minor BETWEEN 1 AND 9007199254740991),
  percentage_basis_points INTEGER CHECK (percentage_basis_points IS NULL OR percentage_basis_points BETWEEN 1 AND 9999),
  minimum_subtotal_minor BIGINT NOT NULL CHECK (minimum_subtotal_minor BETWEEN 0 AND 9007199254740991),
  maximum_redemptions BIGINT CHECK (maximum_redemptions IS NULL OR maximum_redemptions > 0),
  per_buyer_limit INTEGER NOT NULL CHECK (per_buyer_limit > 0),
  eligible_buyer_rules_json JSONB NOT NULL CHECK (jsonb_typeof(eligible_buyer_rules_json) = 'object'),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  CHECK (ends_at > starts_at),
  CHECK (
    (discount_method = 'FIXED_AMOUNT' AND fixed_amount_minor IS NOT NULL AND percentage_basis_points IS NULL)
    OR (discount_method = 'PERCENT_BPS' AND percentage_basis_points IS NOT NULL AND fixed_amount_minor IS NULL)
  )
);
CREATE INDEX ix_coupon_versions_scope ON coupon_versions(product_type, scope_ref, coupon_id, coupon_version);

CREATE TABLE coupon_capacity_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_buyer_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version, buyer_id),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_reservations (
  reservation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(reservation_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  discount_value BIGINT NOT NULL CHECK (discount_value BETWEEN 1 AND 9007199254740991),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  item_ref TEXT NOT NULL CHECK (char_length(item_ref) BETWEEN 1 AND 256),
  item_version TEXT NOT NULL CHECK (char_length(item_version) BETWEEN 1 AND 256),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor BETWEEN 1 AND 9007199254740991),
  discount_minor BIGINT NOT NULL CHECK (discount_minor BETWEEN 1 AND subtotal_minor - 1),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED')),
  order_id TEXT CHECK (order_id IS NULL OR char_length(order_id) BETWEEN 1 AND 255),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  redeemed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT,
  UNIQUE (buyer_id, idempotency_key_hash),
  CHECK ((state = 'RESERVED' AND order_id IS NULL) OR (state <> 'RESERVED' AND order_id IS NOT NULL)),
  CHECK ((state = 'REDEEMED' AND redeemed_at IS NOT NULL) OR (state <> 'REDEEMED' AND redeemed_at IS NULL)),
  CHECK ((state = 'RELEASED' AND released_at IS NOT NULL) OR (state <> 'RELEASED' AND released_at IS NULL))
);
CREATE INDEX ix_coupon_reservations_coupon_state ON coupon_reservations(coupon_id, coupon_version, state, created_at);
CREATE INDEX ix_coupon_reservations_buyer_state ON coupon_reservations(buyer_id, state, created_at);
CREATE UNIQUE INDEX ux_coupon_reservations_order ON coupon_reservations(order_id) WHERE order_id IS NOT NULL;

CREATE FUNCTION w07_guard_coupon_reservation_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(
    NEW.reservation_id, NEW.coupon_id, NEW.coupon_version, NEW.issuer_type, NEW.issuer_id,
    NEW.discount_method, NEW.discount_value, NEW.refund_policy, NEW.buyer_id,
    NEW.idempotency_key_hash, NEW.request_fingerprint, NEW.product_type, NEW.item_ref,
    NEW.item_version, NEW.market_code, NEW.currency, NEW.subtotal_minor, NEW.discount_minor,
    NEW.expires_at, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.reservation_id, OLD.coupon_id, OLD.coupon_version, OLD.issuer_type, OLD.issuer_id,
    OLD.discount_method, OLD.discount_value, OLD.refund_policy, OLD.buyer_id,
    OLD.idempotency_key_hash, OLD.request_fingerprint, OLD.product_type, OLD.item_ref,
    OLD.item_version, OLD.market_code, OLD.currency, OLD.subtotal_minor, OLD.discount_minor,
    OLD.expires_at, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'coupon reservation commercial snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon reservation version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'coupon reservation order binding is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND NOT (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED') THEN
    RAISE EXCEPTION 'coupon reservation order binding requires the attach transition' USING ERRCODE = '23514';
  END IF;
  IF (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at)
     OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
     OR (NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at AND NEW.state <> 'REDEEMED')
     OR (NEW.released_at IS DISTINCT FROM OLD.released_at AND NEW.state <> 'RELEASED') THEN
    RAISE EXCEPTION 'coupon reservation terminal timestamps are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
    (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED')
    OR (OLD.state = 'ORDER_ATTACHED' AND NEW.state IN ('REDEEMED', 'RELEASE_PENDING', 'RELEASED'))
    OR (OLD.state = 'RELEASE_PENDING' AND NEW.state = 'RELEASED')
  ) THEN
    RAISE EXCEPTION 'coupon reservation state transition is invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_reservations_update_guard
BEFORE UPDATE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_reservation_update();

CREATE FUNCTION w07_reject_coupon_reservation_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon reservations are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_reservations_retained
BEFORE DELETE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_reservation_delete();

CREATE FUNCTION w07_guard_coupon_definition_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.coupon_id, NEW.code_digest, NEW.issuer_type, NEW.issuer_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.coupon_id, OLD.code_digest, OLD.issuer_type, OLD.issuer_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'coupon code and issuer identity are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon definition version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('PUBLISHED', 'SUSPENDED', 'REVOKED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('SUSPENDED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'SUSPENDED' AND NEW.status IN ('PUBLISHED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'EXPIRED' AND NEW.status = 'REVOKED')
  ) THEN
    RAISE EXCEPTION 'coupon definition status transition is invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version < OLD.current_version OR NEW.current_version > OLD.current_version + 1 THEN
    RAISE EXCEPTION 'coupon current version must advance by at most one' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version <> OLD.current_version AND NOT EXISTS (
    SELECT 1 FROM coupon_versions
     WHERE coupon_id = NEW.coupon_id AND coupon_version = NEW.current_version
  ) THEN
    RAISE EXCEPTION 'coupon current version must reference an immutable version' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_definitions_update_guard
BEFORE UPDATE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_definition_update();

CREATE FUNCTION w07_reject_coupon_definition_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon definitions are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_definitions_retained
BEFORE DELETE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_definition_delete();

CREATE TABLE coupon_operation_receipts (
  event_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL CHECK (char_length(coupon_id) BETWEEN 1 AND 255),
  coupon_version INTEGER CHECK (coupon_version IS NULL OR coupon_version > 0),
  actor_id TEXT NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 256),
  operation TEXT NOT NULL CHECK (operation IN ('CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED', 'EXPIRED')),
  request_id TEXT NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 256),
  w06_audit_event_id TEXT NOT NULL UNIQUE CHECK (char_length(w06_audit_event_id) BETWEEN 1 AND 256),
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata_json) = 'object')
);
CREATE INDEX ix_coupon_operation_receipts_coupon_time ON coupon_operation_receipts(coupon_id, occurred_at, event_id);

CREATE FUNCTION w07_reject_coupon_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon versions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_versions_immutable_update
BEFORE UPDATE OR DELETE ON coupon_versions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_version_mutation();

CREATE FUNCTION w07_reject_coupon_operation_receipts_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon operation receipt is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_operation_receipts_immutable_update
BEFORE UPDATE OR DELETE ON coupon_operation_receipts
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_operation_receipts_mutation();

COMMIT;
),
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
  version BIGINT NOT NULL CHECK (version > 0),
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at)
);

CREATE TABLE coupon_versions (
  coupon_id TEXT NOT NULL REFERENCES coupon_definitions(coupon_id) ON DELETE RESTRICT,
  coupon_version INTEGER NOT NULL CHECK (coupon_version > 0),
  creator_id TEXT CHECK (creator_id IS NULL OR char_length(creator_id) BETWEEN 1 AND 256),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  scope_ref TEXT NOT NULL CHECK (char_length(scope_ref) BETWEEN 1 AND 256),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  fixed_amount_minor BIGINT CHECK (fixed_amount_minor IS NULL OR fixed_amount_minor BETWEEN 1 AND 9007199254740991),
  percentage_basis_points INTEGER CHECK (percentage_basis_points IS NULL OR percentage_basis_points BETWEEN 1 AND 9999),
  minimum_subtotal_minor BIGINT NOT NULL CHECK (minimum_subtotal_minor BETWEEN 0 AND 9007199254740991),
  maximum_redemptions BIGINT CHECK (maximum_redemptions IS NULL OR maximum_redemptions > 0),
  per_buyer_limit INTEGER NOT NULL CHECK (per_buyer_limit > 0),
  eligible_buyer_rules_json JSONB NOT NULL CHECK (jsonb_typeof(eligible_buyer_rules_json) = 'object'),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  CHECK (ends_at > starts_at),
  CHECK (
    (discount_method = 'FIXED_AMOUNT' AND fixed_amount_minor IS NOT NULL AND percentage_basis_points IS NULL)
    OR (discount_method = 'PERCENT_BPS' AND percentage_basis_points IS NOT NULL AND fixed_amount_minor IS NULL)
  )
);
CREATE INDEX ix_coupon_versions_scope ON coupon_versions(product_type, scope_ref, coupon_id, coupon_version);

CREATE TABLE coupon_capacity_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_buyer_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version, buyer_id),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_reservations (
  reservation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(reservation_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  discount_value BIGINT NOT NULL CHECK (discount_value BETWEEN 1 AND 9007199254740991),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  item_ref TEXT NOT NULL CHECK (char_length(item_ref) BETWEEN 1 AND 256),
  item_version TEXT NOT NULL CHECK (char_length(item_version) BETWEEN 1 AND 256),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor BETWEEN 1 AND 9007199254740991),
  discount_minor BIGINT NOT NULL CHECK (discount_minor BETWEEN 1 AND subtotal_minor - 1),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED')),
  order_id TEXT CHECK (order_id IS NULL OR char_length(order_id) BETWEEN 1 AND 255),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  redeemed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT,
  UNIQUE (buyer_id, idempotency_key_hash),
  CHECK ((state = 'RESERVED' AND order_id IS NULL) OR (state <> 'RESERVED' AND order_id IS NOT NULL)),
  CHECK ((state = 'REDEEMED' AND redeemed_at IS NOT NULL) OR (state <> 'REDEEMED' AND redeemed_at IS NULL)),
  CHECK ((state = 'RELEASED' AND released_at IS NOT NULL) OR (state <> 'RELEASED' AND released_at IS NULL))
);
CREATE INDEX ix_coupon_reservations_coupon_state ON coupon_reservations(coupon_id, coupon_version, state, created_at);
CREATE INDEX ix_coupon_reservations_buyer_state ON coupon_reservations(buyer_id, state, created_at);
CREATE UNIQUE INDEX ux_coupon_reservations_order ON coupon_reservations(order_id) WHERE order_id IS NOT NULL;

CREATE FUNCTION w07_guard_coupon_reservation_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(
    NEW.reservation_id, NEW.coupon_id, NEW.coupon_version, NEW.issuer_type, NEW.issuer_id,
    NEW.discount_method, NEW.discount_value, NEW.refund_policy, NEW.buyer_id,
    NEW.idempotency_key_hash, NEW.request_fingerprint, NEW.product_type, NEW.item_ref,
    NEW.item_version, NEW.market_code, NEW.currency, NEW.subtotal_minor, NEW.discount_minor,
    NEW.expires_at, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.reservation_id, OLD.coupon_id, OLD.coupon_version, OLD.issuer_type, OLD.issuer_id,
    OLD.discount_method, OLD.discount_value, OLD.refund_policy, OLD.buyer_id,
    OLD.idempotency_key_hash, OLD.request_fingerprint, OLD.product_type, OLD.item_ref,
    OLD.item_version, OLD.market_code, OLD.currency, OLD.subtotal_minor, OLD.discount_minor,
    OLD.expires_at, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'coupon reservation commercial snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon reservation version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'coupon reservation order binding is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND NOT (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED') THEN
    RAISE EXCEPTION 'coupon reservation order binding requires the attach transition' USING ERRCODE = '23514';
  END IF;
  IF (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at)
     OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
     OR (NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at AND NEW.state <> 'REDEEMED')
     OR (NEW.released_at IS DISTINCT FROM OLD.released_at AND NEW.state <> 'RELEASED') THEN
    RAISE EXCEPTION 'coupon reservation terminal timestamps are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
    (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED')
    OR (OLD.state = 'ORDER_ATTACHED' AND NEW.state IN ('REDEEMED', 'RELEASE_PENDING', 'RELEASED'))
    OR (OLD.state = 'RELEASE_PENDING' AND NEW.state = 'RELEASED')
  ) THEN
    RAISE EXCEPTION 'coupon reservation state transition is invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_reservations_update_guard
BEFORE UPDATE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_reservation_update();

CREATE FUNCTION w07_reject_coupon_reservation_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon reservations are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_reservations_retained
BEFORE DELETE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_reservation_delete();

CREATE FUNCTION w07_guard_coupon_definition_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.coupon_id, NEW.code_digest, NEW.issuer_type, NEW.issuer_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.coupon_id, OLD.code_digest, OLD.issuer_type, OLD.issuer_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'coupon code and issuer identity are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon definition version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('PUBLISHED', 'SUSPENDED', 'REVOKED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('SUSPENDED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'SUSPENDED' AND NEW.status IN ('PUBLISHED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'EXPIRED' AND NEW.status = 'REVOKED')
  ) THEN
    RAISE EXCEPTION 'coupon definition status transition is invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version < OLD.current_version OR NEW.current_version > OLD.current_version + 1 THEN
    RAISE EXCEPTION 'coupon current version must advance by at most one' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version <> OLD.current_version AND NOT EXISTS (
    SELECT 1 FROM coupon_versions
     WHERE coupon_id = NEW.coupon_id AND coupon_version = NEW.current_version
  ) THEN
    RAISE EXCEPTION 'coupon current version must reference an immutable version' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_definitions_update_guard
BEFORE UPDATE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_definition_update();

CREATE FUNCTION w07_reject_coupon_definition_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon definitions are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_definitions_retained
BEFORE DELETE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_definition_delete();

CREATE TABLE coupon_operation_receipts (
  event_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL CHECK (char_length(coupon_id) BETWEEN 1 AND 255),
  coupon_version INTEGER CHECK (coupon_version IS NULL OR coupon_version > 0),
  actor_id TEXT NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 256),
  operation TEXT NOT NULL CHECK (operation IN ('CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED', 'EXPIRED')),
  request_id TEXT NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 256),
  w06_audit_event_id TEXT NOT NULL UNIQUE CHECK (char_length(w06_audit_event_id) BETWEEN 1 AND 256),
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata_json) = 'object')
);
CREATE INDEX ix_coupon_operation_receipts_coupon_time ON coupon_operation_receipts(coupon_id, occurred_at, event_id);

CREATE FUNCTION w07_reject_coupon_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon versions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_versions_immutable_update
BEFORE UPDATE OR DELETE ON coupon_versions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_version_mutation();

CREATE FUNCTION w07_reject_coupon_operation_receipts_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon operation receipt is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_operation_receipts_immutable_update
BEFORE UPDATE OR DELETE ON coupon_operation_receipts
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_operation_receipts_mutation();

COMMIT;
),
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
  version BIGINT NOT NULL CHECK (version > 0),
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at)
);

CREATE TABLE coupon_versions (
  coupon_id TEXT NOT NULL REFERENCES coupon_definitions(coupon_id) ON DELETE RESTRICT,
  coupon_version INTEGER NOT NULL CHECK (coupon_version > 0),
  creator_id TEXT CHECK (creator_id IS NULL OR char_length(creator_id) BETWEEN 1 AND 256),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  scope_ref TEXT NOT NULL CHECK (char_length(scope_ref) BETWEEN 1 AND 256),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  fixed_amount_minor BIGINT CHECK (fixed_amount_minor IS NULL OR fixed_amount_minor BETWEEN 1 AND 9007199254740991),
  percentage_basis_points INTEGER CHECK (percentage_basis_points IS NULL OR percentage_basis_points BETWEEN 1 AND 9999),
  minimum_subtotal_minor BIGINT NOT NULL CHECK (minimum_subtotal_minor BETWEEN 0 AND 9007199254740991),
  maximum_redemptions BIGINT CHECK (maximum_redemptions IS NULL OR maximum_redemptions > 0),
  per_buyer_limit INTEGER NOT NULL CHECK (per_buyer_limit > 0),
  eligible_buyer_rules_json JSONB NOT NULL CHECK (jsonb_typeof(eligible_buyer_rules_json) = 'object'),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  CHECK (ends_at > starts_at),
  CHECK (
    (discount_method = 'FIXED_AMOUNT' AND fixed_amount_minor IS NOT NULL AND percentage_basis_points IS NULL)
    OR (discount_method = 'PERCENT_BPS' AND percentage_basis_points IS NOT NULL AND fixed_amount_minor IS NULL)
  )
);
CREATE INDEX ix_coupon_versions_scope ON coupon_versions(product_type, scope_ref, coupon_id, coupon_version);

CREATE TABLE coupon_capacity_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_buyer_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version, buyer_id),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_reservations (
  reservation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(reservation_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  discount_value BIGINT NOT NULL CHECK (discount_value BETWEEN 1 AND 9007199254740991),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  item_ref TEXT NOT NULL CHECK (char_length(item_ref) BETWEEN 1 AND 256),
  item_version TEXT NOT NULL CHECK (char_length(item_version) BETWEEN 1 AND 256),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor BETWEEN 1 AND 9007199254740991),
  discount_minor BIGINT NOT NULL CHECK (discount_minor BETWEEN 1 AND subtotal_minor - 1),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED')),
  order_id TEXT CHECK (order_id IS NULL OR char_length(order_id) BETWEEN 1 AND 255),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  redeemed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT,
  UNIQUE (buyer_id, idempotency_key_hash),
  CHECK ((state = 'RESERVED' AND order_id IS NULL) OR (state <> 'RESERVED' AND order_id IS NOT NULL)),
  CHECK ((state = 'REDEEMED' AND redeemed_at IS NOT NULL) OR (state <> 'REDEEMED' AND redeemed_at IS NULL)),
  CHECK ((state = 'RELEASED' AND released_at IS NOT NULL) OR (state <> 'RELEASED' AND released_at IS NULL))
);
CREATE INDEX ix_coupon_reservations_coupon_state ON coupon_reservations(coupon_id, coupon_version, state, created_at);
CREATE INDEX ix_coupon_reservations_buyer_state ON coupon_reservations(buyer_id, state, created_at);
CREATE UNIQUE INDEX ux_coupon_reservations_order ON coupon_reservations(order_id) WHERE order_id IS NOT NULL;

CREATE FUNCTION w07_guard_coupon_reservation_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(
    NEW.reservation_id, NEW.coupon_id, NEW.coupon_version, NEW.issuer_type, NEW.issuer_id,
    NEW.discount_method, NEW.discount_value, NEW.refund_policy, NEW.buyer_id,
    NEW.idempotency_key_hash, NEW.request_fingerprint, NEW.product_type, NEW.item_ref,
    NEW.item_version, NEW.market_code, NEW.currency, NEW.subtotal_minor, NEW.discount_minor,
    NEW.expires_at, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.reservation_id, OLD.coupon_id, OLD.coupon_version, OLD.issuer_type, OLD.issuer_id,
    OLD.discount_method, OLD.discount_value, OLD.refund_policy, OLD.buyer_id,
    OLD.idempotency_key_hash, OLD.request_fingerprint, OLD.product_type, OLD.item_ref,
    OLD.item_version, OLD.market_code, OLD.currency, OLD.subtotal_minor, OLD.discount_minor,
    OLD.expires_at, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'coupon reservation commercial snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon reservation version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'coupon reservation order binding is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND NOT (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED') THEN
    RAISE EXCEPTION 'coupon reservation order binding requires the attach transition' USING ERRCODE = '23514';
  END IF;
  IF (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at)
     OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
     OR (NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at AND NEW.state <> 'REDEEMED')
     OR (NEW.released_at IS DISTINCT FROM OLD.released_at AND NEW.state <> 'RELEASED') THEN
    RAISE EXCEPTION 'coupon reservation terminal timestamps are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
    (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED')
    OR (OLD.state = 'ORDER_ATTACHED' AND NEW.state IN ('REDEEMED', 'RELEASE_PENDING', 'RELEASED'))
    OR (OLD.state = 'RELEASE_PENDING' AND NEW.state = 'RELEASED')
  ) THEN
    RAISE EXCEPTION 'coupon reservation state transition is invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_reservations_update_guard
BEFORE UPDATE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_reservation_update();

CREATE FUNCTION w07_reject_coupon_reservation_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon reservations are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_reservations_retained
BEFORE DELETE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_reservation_delete();

CREATE FUNCTION w07_guard_coupon_definition_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.coupon_id, NEW.code_digest, NEW.issuer_type, NEW.issuer_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.coupon_id, OLD.code_digest, OLD.issuer_type, OLD.issuer_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'coupon code and issuer identity are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon definition version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('PUBLISHED', 'SUSPENDED', 'REVOKED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('SUSPENDED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'SUSPENDED' AND NEW.status IN ('PUBLISHED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'EXPIRED' AND NEW.status = 'REVOKED')
  ) THEN
    RAISE EXCEPTION 'coupon definition status transition is invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version < OLD.current_version OR NEW.current_version > OLD.current_version + 1 THEN
    RAISE EXCEPTION 'coupon current version must advance by at most one' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version <> OLD.current_version AND NOT EXISTS (
    SELECT 1 FROM coupon_versions
     WHERE coupon_id = NEW.coupon_id AND coupon_version = NEW.current_version
  ) THEN
    RAISE EXCEPTION 'coupon current version must reference an immutable version' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_definitions_update_guard
BEFORE UPDATE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_definition_update();

CREATE FUNCTION w07_reject_coupon_definition_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon definitions are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_definitions_retained
BEFORE DELETE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_definition_delete();

CREATE TABLE coupon_operation_receipts (
  event_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL CHECK (char_length(coupon_id) BETWEEN 1 AND 255),
  coupon_version INTEGER CHECK (coupon_version IS NULL OR coupon_version > 0),
  actor_id TEXT NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 256),
  operation TEXT NOT NULL CHECK (operation IN ('CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED', 'EXPIRED')),
  request_id TEXT NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 256),
  w06_audit_event_id TEXT NOT NULL UNIQUE CHECK (char_length(w06_audit_event_id) BETWEEN 1 AND 256),
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata_json) = 'object')
);
CREATE INDEX ix_coupon_operation_receipts_coupon_time ON coupon_operation_receipts(coupon_id, occurred_at, event_id);

CREATE FUNCTION w07_reject_coupon_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon versions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_versions_immutable_update
BEFORE UPDATE OR DELETE ON coupon_versions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_version_mutation();

CREATE FUNCTION w07_reject_coupon_operation_receipts_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon operation receipt is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_operation_receipts_immutable_update
BEFORE UPDATE OR DELETE ON coupon_operation_receipts
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_operation_receipts_mutation();

COMMIT;
),
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  status TEXT NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED')),
  version BIGINT NOT NULL CHECK (version > 0),
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at)
);

CREATE TABLE coupon_versions (
  coupon_id TEXT NOT NULL REFERENCES coupon_definitions(coupon_id) ON DELETE RESTRICT,
  coupon_version INTEGER NOT NULL CHECK (coupon_version > 0),
  creator_id TEXT CHECK (creator_id IS NULL OR char_length(creator_id) BETWEEN 1 AND 256),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  scope_ref TEXT NOT NULL CHECK (char_length(scope_ref) BETWEEN 1 AND 256),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  fixed_amount_minor BIGINT CHECK (fixed_amount_minor IS NULL OR fixed_amount_minor BETWEEN 1 AND 9007199254740991),
  percentage_basis_points INTEGER CHECK (percentage_basis_points IS NULL OR percentage_basis_points BETWEEN 1 AND 9999),
  minimum_subtotal_minor BIGINT NOT NULL CHECK (minimum_subtotal_minor BETWEEN 0 AND 9007199254740991),
  maximum_redemptions BIGINT CHECK (maximum_redemptions IS NULL OR maximum_redemptions > 0),
  per_buyer_limit INTEGER NOT NULL CHECK (per_buyer_limit > 0),
  eligible_buyer_rules_json JSONB NOT NULL CHECK (jsonb_typeof(eligible_buyer_rules_json) = 'object'),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by TEXT NOT NULL CHECK (char_length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  CHECK (ends_at > starts_at),
  CHECK (
    (discount_method = 'FIXED_AMOUNT' AND fixed_amount_minor IS NOT NULL AND percentage_basis_points IS NULL)
    OR (discount_method = 'PERCENT_BPS' AND percentage_basis_points IS NOT NULL AND fixed_amount_minor IS NULL)
  )
);
CREATE INDEX ix_coupon_versions_scope ON coupon_versions(product_type, scope_ref, coupon_id, coupon_version);

CREATE TABLE coupon_capacity_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_buyer_counters (
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  reserved_count BIGINT NOT NULL DEFAULT 0 CHECK (reserved_count >= 0),
  redeemed_count BIGINT NOT NULL DEFAULT 0 CHECK (redeemed_count >= 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (coupon_id, coupon_version, buyer_id),
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT
);

CREATE TABLE coupon_reservations (
  reservation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(reservation_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL,
  coupon_version INTEGER NOT NULL,
  issuer_type TEXT NOT NULL CHECK (issuer_type IN ('CREATOR', 'PLATFORM')),
  issuer_id TEXT NOT NULL CHECK (char_length(issuer_id) BETWEEN 1 AND 256),
  discount_method TEXT NOT NULL CHECK (discount_method IN ('FIXED_AMOUNT', 'PERCENT_BPS')),
  discount_value BIGINT NOT NULL CHECK (discount_value BETWEEN 1 AND 9007199254740991),
  refund_policy TEXT NOT NULL CHECK (refund_policy = 'NO_RESTORE'),
  buyer_id TEXT NOT NULL CHECK (char_length(buyer_id) BETWEEN 1 AND 256),
  idempotency_key_hash TEXT NOT NULL CHECK (idempotency_key_hash ~ '^[a-f0-9]{64}$'),
  request_fingerprint TEXT NOT NULL CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('MEMBERSHIP_PLAN', 'SINGLE_ARTICLE')),
  item_ref TEXT NOT NULL CHECK (char_length(item_ref) BETWEEN 1 AND 256),
  item_version TEXT NOT NULL CHECK (char_length(item_version) BETWEEN 1 AND 256),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  subtotal_minor BIGINT NOT NULL CHECK (subtotal_minor BETWEEN 1 AND 9007199254740991),
  discount_minor BIGINT NOT NULL CHECK (discount_minor BETWEEN 1 AND subtotal_minor - 1),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED')),
  order_id TEXT CHECK (order_id IS NULL OR char_length(order_id) BETWEEN 1 AND 255),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  redeemed_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  FOREIGN KEY (coupon_id, coupon_version) REFERENCES coupon_versions(coupon_id, coupon_version) ON DELETE RESTRICT,
  UNIQUE (buyer_id, idempotency_key_hash),
  CHECK ((state = 'RESERVED' AND order_id IS NULL) OR (state <> 'RESERVED' AND order_id IS NOT NULL)),
  CHECK ((state = 'REDEEMED' AND redeemed_at IS NOT NULL) OR (state <> 'REDEEMED' AND redeemed_at IS NULL)),
  CHECK ((state = 'RELEASED' AND released_at IS NOT NULL) OR (state <> 'RELEASED' AND released_at IS NULL))
);
CREATE INDEX ix_coupon_reservations_coupon_state ON coupon_reservations(coupon_id, coupon_version, state, created_at);
CREATE INDEX ix_coupon_reservations_buyer_state ON coupon_reservations(buyer_id, state, created_at);
CREATE UNIQUE INDEX ux_coupon_reservations_order ON coupon_reservations(order_id) WHERE order_id IS NOT NULL;

CREATE FUNCTION w07_guard_coupon_reservation_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(
    NEW.reservation_id, NEW.coupon_id, NEW.coupon_version, NEW.issuer_type, NEW.issuer_id,
    NEW.discount_method, NEW.discount_value, NEW.refund_policy, NEW.buyer_id,
    NEW.idempotency_key_hash, NEW.request_fingerprint, NEW.product_type, NEW.item_ref,
    NEW.item_version, NEW.market_code, NEW.currency, NEW.subtotal_minor, NEW.discount_minor,
    NEW.expires_at, NEW.created_at
  ) IS DISTINCT FROM ROW(
    OLD.reservation_id, OLD.coupon_id, OLD.coupon_version, OLD.issuer_type, OLD.issuer_id,
    OLD.discount_method, OLD.discount_value, OLD.refund_policy, OLD.buyer_id,
    OLD.idempotency_key_hash, OLD.request_fingerprint, OLD.product_type, OLD.item_ref,
    OLD.item_version, OLD.market_code, OLD.currency, OLD.subtotal_minor, OLD.discount_minor,
    OLD.expires_at, OLD.created_at
  ) THEN
    RAISE EXCEPTION 'coupon reservation commercial snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon reservation version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id THEN
    RAISE EXCEPTION 'coupon reservation order binding is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND NOT (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED') THEN
    RAISE EXCEPTION 'coupon reservation order binding requires the attach transition' USING ERRCODE = '23514';
  END IF;
  IF (OLD.redeemed_at IS NOT NULL AND NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at)
     OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at)
     OR (NEW.redeemed_at IS DISTINCT FROM OLD.redeemed_at AND NEW.state <> 'REDEEMED')
     OR (NEW.released_at IS DISTINCT FROM OLD.released_at AND NEW.state <> 'RELEASED') THEN
    RAISE EXCEPTION 'coupon reservation terminal timestamps are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
    (OLD.state = 'RESERVED' AND NEW.state = 'ORDER_ATTACHED')
    OR (OLD.state = 'ORDER_ATTACHED' AND NEW.state IN ('REDEEMED', 'RELEASE_PENDING', 'RELEASED'))
    OR (OLD.state = 'RELEASE_PENDING' AND NEW.state = 'RELEASED')
  ) THEN
    RAISE EXCEPTION 'coupon reservation state transition is invalid' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_reservations_update_guard
BEFORE UPDATE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_reservation_update();

CREATE FUNCTION w07_reject_coupon_reservation_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon reservations are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_reservations_retained
BEFORE DELETE ON coupon_reservations
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_reservation_delete();

CREATE FUNCTION w07_guard_coupon_definition_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.coupon_id, NEW.code_digest, NEW.issuer_type, NEW.issuer_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.coupon_id, OLD.code_digest, OLD.issuer_type, OLD.issuer_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'coupon code and issuer identity are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'coupon definition version must advance exactly once' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'DRAFT' AND NEW.status IN ('PUBLISHED', 'SUSPENDED', 'REVOKED'))
    OR (OLD.status = 'PUBLISHED' AND NEW.status IN ('SUSPENDED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'SUSPENDED' AND NEW.status IN ('PUBLISHED', 'EXPIRED', 'REVOKED'))
    OR (OLD.status = 'EXPIRED' AND NEW.status = 'REVOKED')
  ) THEN
    RAISE EXCEPTION 'coupon definition status transition is invalid' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version < OLD.current_version OR NEW.current_version > OLD.current_version + 1 THEN
    RAISE EXCEPTION 'coupon current version must advance by at most one' USING ERRCODE = '23514';
  END IF;
  IF NEW.current_version <> OLD.current_version AND NOT EXISTS (
    SELECT 1 FROM coupon_versions
     WHERE coupon_id = NEW.coupon_id AND coupon_version = NEW.current_version
  ) THEN
    RAISE EXCEPTION 'coupon current version must reference an immutable version' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coupon_definitions_update_guard
BEFORE UPDATE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_guard_coupon_definition_update();

CREATE FUNCTION w07_reject_coupon_definition_delete()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon definitions are retained' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_definitions_retained
BEFORE DELETE ON coupon_definitions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_definition_delete();

CREATE TABLE coupon_operation_receipts (
  event_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 255),
  coupon_id TEXT NOT NULL CHECK (char_length(coupon_id) BETWEEN 1 AND 255),
  coupon_version INTEGER CHECK (coupon_version IS NULL OR coupon_version > 0),
  actor_id TEXT NOT NULL CHECK (char_length(actor_id) BETWEEN 1 AND 256),
  operation TEXT NOT NULL CHECK (operation IN ('CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASE_PENDING', 'RELEASED', 'EXPIRED')),
  request_id TEXT NOT NULL CHECK (char_length(request_id) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (char_length(correlation_id) BETWEEN 1 AND 256),
  w06_audit_event_id TEXT NOT NULL UNIQUE CHECK (char_length(w06_audit_event_id) BETWEEN 1 AND 256),
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata_json) = 'object')
);
CREATE INDEX ix_coupon_operation_receipts_coupon_time ON coupon_operation_receipts(coupon_id, occurred_at, event_id);

CREATE FUNCTION w07_reject_coupon_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon versions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_versions_immutable_update
BEFORE UPDATE OR DELETE ON coupon_versions
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_version_mutation();

CREATE FUNCTION w07_reject_coupon_operation_receipts_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'coupon operation receipt is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER coupon_operation_receipts_immutable_update
BEFORE UPDATE OR DELETE ON coupon_operation_receipts
FOR EACH ROW EXECUTE FUNCTION w07_reject_coupon_operation_receipts_mutation();

COMMIT;
