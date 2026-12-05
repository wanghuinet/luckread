\set ON_ERROR_STOP on
BEGIN;

DO $coupon_schema_verify$
DECLARE
  actual TEXT[];
  expected TEXT[];
BEGIN
  IF current_database() <> 'luckread_schema'
     OR current_setting('server_version_num')::INTEGER / 10000 <> 18 THEN
    RAISE EXCEPTION 'W07 coupon rehearsal is restricted to disposable PostgreSQL 18 luckread_schema';
  END IF;

  expected := ARRAY['coupon_buyer_counters','coupon_capacity_counters','coupon_definitions',
    'coupon_operation_receipts','coupon_reservations','coupon_versions'];
  SELECT array_agg(table_name ORDER BY table_name) INTO actual
    FROM information_schema.tables
   WHERE table_schema='public' AND table_type='BASE TABLE'
     AND table_name = ANY(expected);
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'W07 coupon tables missing or drifted: %', actual;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname='public' AND tablename='coupon_definitions'
       AND indexdef ILIKE 'CREATE UNIQUE INDEX%' AND indexdef ILIKE '%(code_digest)%'
  ) THEN
    RAISE EXCEPTION 'Coupon code digest must be globally unique and stable across versions';
  END IF;

  IF (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_definitions' AND t.tgname='coupon_definitions_update_guard'
         AND NOT t.tgisinternal) <> 1
     OR (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_definitions' AND t.tgname='coupon_definitions_retained'
         AND NOT t.tgisinternal) <> 1 THEN
    RAISE EXCEPTION 'Coupon definition identity and retention guards are incomplete';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname='public' AND tablename='coupon_reservations'
       AND indexname='ux_coupon_reservations_order'
       AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
  ) THEN
    RAISE EXCEPTION 'Coupon order binding must be unique';
  END IF;

  IF (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='coupon_versions'::regclass AND contype='f') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='coupon_reservations'::regclass AND contype='f') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='coupon_capacity_counters'::regclass AND contype='f') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='coupon_buyer_counters'::regclass AND contype='f') <> 1 THEN
    RAISE EXCEPTION 'Coupon schema must use only local W07 foreign keys';
  END IF;

  IF (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_versions' AND t.tgname='coupon_versions_immutable_update'
         AND NOT t.tgisinternal) <> 1
     OR (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_operation_receipts' AND t.tgname='coupon_operation_receipts_immutable_update'
         AND NOT t.tgisinternal) <> 1
     OR (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_reservations' AND t.tgname='coupon_reservations_update_guard'
         AND NOT t.tgisinternal) <> 1
     OR (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
       WHERE c.relname='coupon_reservations' AND t.tgname='coupon_reservations_retained'
         AND NOT t.tgisinternal) <> 1 THEN
    RAISE EXCEPTION 'Coupon immutable-version, reservation and W06 receipt guards are incomplete';
  END IF;
END;
$coupon_schema_verify$;

INSERT INTO coupon_definitions (
  coupon_id, code_digest, issuer_type, issuer_id, current_version, status, version, created_by, created_at, updated_at
) VALUES (
  'coupon_rehearsal', repeat('a',64), 'CREATOR', 'creator_rehearsal', 1, 'PUBLISHED', 1,
  'creator_rehearsal', TIMESTAMPTZ '2026-12-05 00:00:00+00', TIMESTAMPTZ '2026-12-05 00:00:00+00'
);
INSERT INTO coupon_versions (
  coupon_id, coupon_version, creator_id, product_type, scope_ref, currency,
  discount_method, fixed_amount_minor, percentage_basis_points, minimum_subtotal_minor,
  maximum_redemptions, per_buyer_limit, eligible_buyer_rules_json, refund_policy,
  starts_at, ends_at, created_by, created_at
) VALUES (
  'coupon_rehearsal', 1, 'creator_rehearsal', 'MEMBERSHIP_PLAN',
  'plan_rehearsal', 'USD', 'PERCENT_BPS', NULL, 1500, 100, 5, 1, '{}'::jsonb, 'NO_RESTORE',
  TIMESTAMPTZ '2026-12-05 00:00:00+00', TIMESTAMPTZ '2026-12-12 00:00:00+00',
  'creator_rehearsal', TIMESTAMPTZ '2026-12-05 00:00:00+00'
);
INSERT INTO coupon_capacity_counters (
  coupon_id, coupon_version, reserved_count, redeemed_count, updated_at
) VALUES ('coupon_rehearsal', 1, 1, 0, TIMESTAMPTZ '2026-12-05 00:00:00+00');
INSERT INTO coupon_buyer_counters (
  coupon_id, coupon_version, buyer_id, reserved_count, redeemed_count, updated_at
) VALUES ('coupon_rehearsal', 1, 'buyer_rehearsal', 1, 0, TIMESTAMPTZ '2026-12-05 00:00:00+00');
INSERT INTO coupon_reservations (
  reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy,
  buyer_id, idempotency_key_hash, request_fingerprint, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor,
  state, order_id, version, expires_at, created_at, updated_at
) VALUES (
  'reservation_rehearsal', 'coupon_rehearsal', 1, 'CREATOR', 'creator_rehearsal', 'PERCENT_BPS', 1500, 'NO_RESTORE',
  'buyer_rehearsal', repeat('b',64), repeat('c',64), 'MEMBERSHIP_PLAN', 'plan_rehearsal', '1', 'US-CA', 'USD', 1000, 150,
  'RESERVED', NULL, 1, TIMESTAMPTZ '2026-12-05 00:15:00+00',
  TIMESTAMPTZ '2026-12-05 00:00:00+00', TIMESTAMPTZ '2026-12-05 00:00:00+00'
);
INSERT INTO coupon_operation_receipts (
  event_id, coupon_id, coupon_version, actor_id, operation, request_id, correlation_id, w06_audit_event_id, occurred_at, metadata_json
) VALUES (
  'coupon_event_rehearsal', 'coupon_rehearsal', 1, 'creator_rehearsal', 'CREATED',
  'request_rehearsal', 'correlation_rehearsal', 'w06_event_rehearsal', TIMESTAMPTZ '2026-12-05 00:00:00+00', '{}'::jsonb
);

DO $coupon_negative_verify$
BEGIN
  BEGIN
    UPDATE coupon_definitions SET code_digest=repeat('b',64), version=version+1
     WHERE coupon_id='coupon_rehearsal';
    RAISE EXCEPTION 'immutable coupon code digest unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE coupon_versions SET percentage_basis_points=2000
     WHERE coupon_id='coupon_rehearsal' AND coupon_version=1; SET percentage_basis_points=2000
     WHERE coupon_id='coupon_rehearsal' AND coupon_version=1;
    RAISE EXCEPTION 'immutable coupon version unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO coupon_reservations (
      reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy,
      buyer_id, idempotency_key_hash, request_fingerprint, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor,
      state, version, expires_at, created_at, updated_at
    ) VALUES (
      'reservation_duplicate', 'coupon_rehearsal', 1, 'CREATOR', 'creator_rehearsal', 'PERCENT_BPS', 1500, 'NO_RESTORE',
      'buyer_rehearsal', repeat('b',64), repeat('d',64), 'MEMBERSHIP_PLAN', 'plan_rehearsal', '1', 'US-CA', 'USD', 1000, 150,
      'RESERVED', 1, TIMESTAMPTZ '2026-12-05 00:15:00+00',
      TIMESTAMPTZ '2026-12-05 00:00:01+00', TIMESTAMPTZ '2026-12-05 00:00:01+00'
    );
    RAISE EXCEPTION 'duplicate buyer idempotency reservation unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    UPDATE coupon_reservations SET discount_minor=160 WHERE reservation_id='reservation_rehearsal';
    RAISE EXCEPTION 'immutable coupon reservation snapshot unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    UPDATE coupon_operation_receipts SET operation='PUBLISHED' WHERE event_id='coupon_event_rehearsal';
    RAISE EXCEPTION 'append-only coupon operation receipt unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$coupon_negative_verify$;

SELECT 'W07_COUPON_POSTGRES18_REHEARSAL_PASS' AS evidence;
ROLLBACK;
