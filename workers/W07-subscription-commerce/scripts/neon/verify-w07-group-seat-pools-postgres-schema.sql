DO $group_seat_pool_verify$
DECLARE
  pool_columns INTEGER;
  slot_columns INTEGER;
  event_columns INTEGER;
  local_foreign_keys INTEGER;
BEGIN
  SELECT COUNT(*) INTO pool_columns FROM information_schema.columns
   WHERE table_schema='public' AND table_name='group_seat_pools';
  SELECT COUNT(*) INTO slot_columns FROM information_schema.columns
   WHERE table_schema='public' AND table_name='group_seat_slots';
  SELECT COUNT(*) INTO event_columns FROM information_schema.columns
   WHERE table_schema='public' AND table_name='group_seat_pool_events';
  IF pool_columns <> 20 OR slot_columns <> 12 OR event_columns <> 10 THEN
    RAISE EXCEPTION 'W07 group seat-pool table column contract drifted: pools %, slots %, events %',
      pool_columns,slot_columns,event_columns;
  END IF;
  IF (SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN (
    'ix_group_seat_pools_workspace_state','ix_group_seat_pools_purchaser_created',
    'uq_group_seat_active_beneficiary','uq_group_seat_w08_membership',
    'ix_group_seat_pool_events_pool_created','uq_group_seat_transfer_request_idempotency'
  )) <> 6 THEN
    RAISE EXCEPTION 'W07 group seat-pool index contract incomplete';
  END IF;
  IF (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='group_seat_pool_events'
        AND NOT t.tgisinternal AND t.tgname='group_seat_pool_events_immutable') <> 1 THEN
    RAISE EXCEPTION 'W07 group seat-pool immutable event trigger missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='group_seat_pool_events'::regclass
       AND contype='c' AND pg_get_constraintdef(oid) LIKE '%SEAT_TRANSFERRED%'
  ) THEN
    RAISE EXCEPTION 'W07 group seat-pool transfer event type is not permitted';
  END IF;
  SELECT COUNT(*) INTO local_foreign_keys FROM pg_constraint
   WHERE contype='f' AND conrelid IN (
     'group_seat_pools'::regclass,'group_seat_slots'::regclass,'group_seat_pool_events'::regclass
   );
  IF local_foreign_keys <> 3 THEN
    RAISE EXCEPTION 'W07 group seat-pool must contain only its three same-owner foreign keys, found %',local_foreign_keys;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE contype='f'
      AND conrelid IN ('group_seat_pools'::regclass,'group_seat_slots'::regclass,'group_seat_pool_events'::regclass)
      AND confrelid NOT IN ('group_seat_pools'::regclass,'group_seat_slots'::regclass,'group_seat_pool_events'::regclass)
  ) THEN
    RAISE EXCEPTION 'W07 group seat-pool has a cross-domain foreign key';
  END IF;
END;
$group_seat_pool_verify$;
SELECT json_build_object(
 'status','W07_GROUP_SEAT_POOL_SCHEMA_PASS',
 'tables',json_build_array('group_seat_pools','group_seat_slots','group_seat_pool_events'),
 'seatCountLimit',500,
 'foreignKeyBoundary','W07_LOCAL_ONLY'
);
