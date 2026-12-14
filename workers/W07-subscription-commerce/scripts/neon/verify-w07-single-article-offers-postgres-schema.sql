\set ON_ERROR_STOP on
BEGIN;

DO $article_offer_schema_verify$
DECLARE
  actual TEXT[];
  expected TEXT[];
  offer_version_immutable BOOLEAN;
  offer_audit_immutable BOOLEAN;
BEGIN
  IF current_database() <> 'luckread_schema'
     OR current_setting('server_version_num')::INTEGER / 10000 <> 18 THEN
    RAISE EXCEPTION 'ArticleOffer rehearsal is restricted to disposable PostgreSQL 18 luckread_schema';
  END IF;

  expected := ARRAY['article_offer_audit','article_offer_idempotency_receipts',
    'article_offer_versions','article_offers'];
  SELECT array_agg(table_name ORDER BY table_name) INTO actual
    FROM information_schema.tables
   WHERE table_schema='public' AND table_type='BASE TABLE'
     AND table_name = ANY(expected);
  IF actual IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'ArticleOffer tables missing or drifted: %', actual;
  END IF;

  expected := ARRAY['content_id','created_at','created_by','creator_id','current_version',
    'offer_id','status','updated_at','version'];
  SELECT array_agg(column_name ORDER BY column_name) INTO actual
    FROM information_schema.columns WHERE table_schema='public' AND table_name='article_offers';
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'article_offers columns drift: %', actual; END IF;

  expected := ARRAY['content_version','created_at','created_by','currency','ip_authority_snapshots_json',
    'ip_id','offer_id','offer_version','price_decision_ref','price_minor','rights_decision_id',
    'rights_decision_version','territory_codes_json'];
  SELECT array_agg(column_name ORDER BY column_name) INTO actual
    FROM information_schema.columns WHERE table_schema='public' AND table_name='article_offer_versions';
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'article_offer_versions columns drift: %', actual; END IF;

  IF (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='article_offer_versions'::regclass AND contype='f') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='article_offer_idempotency_receipts'::regclass AND contype='f') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
       WHERE conrelid='article_offer_audit'::regclass AND contype='f') <> 1 THEN
    RAISE EXCEPTION 'ArticleOffer expected only its local W07-owned foreign keys';
  END IF;

  SELECT COUNT(*)=1 INTO offer_version_immutable
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname='article_offer_versions'
     AND t.tgname='article_offer_versions_no_update_delete' AND NOT t.tgisinternal;
  SELECT COUNT(*)=2 INTO offer_audit_immutable
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname='article_offer_audit'
     AND t.tgname IN ('article_offer_audit_no_update_delete','article_offer_audit_no_truncate')
     AND NOT t.tgisinternal;
  IF NOT offer_version_immutable OR NOT offer_audit_immutable THEN
    RAISE EXCEPTION 'ArticleOffer immutable-version/audit trigger set incomplete';
  END IF;
END;
$article_offer_schema_verify$;

INSERT INTO article_offers (
  offer_id, content_id, creator_id, current_version, status, version,
  created_by, created_at, updated_at
) VALUES (
  'offer_rehearsal', 'content_rehearsal', 'creator_rehearsal', 1, 'DRAFT', 1,
  'creator_rehearsal', TIMESTAMPTZ '2026-12-04 00:00:00+00', TIMESTAMPTZ '2026-12-04 00:00:00+00'
);
INSERT INTO article_offer_versions (
  offer_id, offer_version, content_version, ip_id, ip_authority_snapshots_json, price_minor, currency, territory_codes_json,
  rights_decision_id, rights_decision_version, price_decision_ref, created_by, created_at
) VALUES (
  'offer_rehearsal', 1, 'content-v1', 'ip_rehearsal', '[{"territory":"US","snapshot":{"ip":{"ipId":"ip_rehearsal"},"disputeOpen":false}}]', 499, 'USD', '["US","SG"]',
  'rights-decision-v1', 1, 'price-decision-v1', 'creator_rehearsal',
  TIMESTAMPTZ '2026-12-04 00:00:00+00'
);
INSERT INTO article_offer_idempotency_receipts (
  receipt_id, actor_id, idempotency_key_hash, request_fingerprint,
  offer_id, offer_version, response_json, created_at
) VALUES (
  'receipt_rehearsal', 'creator_rehearsal', repeat('a',64), repeat('b',64),
  'offer_rehearsal', 1, '{"offerId":"offer_rehearsal","version":1}'::jsonb,
  TIMESTAMPTZ '2026-12-04 00:00:00+00'
);
INSERT INTO article_offer_audit (
  event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
  request_id, correlation_id, occurred_at
) VALUES (
  'event_rehearsal', 'offer_rehearsal', 1, 'creator_rehearsal', 'CREATED',
  NULL, 'DRAFT', 'request_rehearsal', 'correlation_rehearsal',
  TIMESTAMPTZ '2026-12-04 00:00:00+00'
);

DO $article_offer_negative_verify$
BEGIN
  BEGIN
    UPDATE article_offer_versions SET price_minor=500
     WHERE offer_id='offer_rehearsal' AND offer_version=1;
    RAISE EXCEPTION 'immutable ArticleOfferVersion unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    UPDATE article_offer_audit SET to_status='ACTIVE' WHERE event_id='event_rehearsal';
    RAISE EXCEPTION 'append-only ArticleOffer audit unexpectedly allowed UPDATE';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO article_offer_idempotency_receipts (
      receipt_id, actor_id, idempotency_key_hash, request_fingerprint,
      offer_id, offer_version, response_json, created_at
    ) VALUES (
      'receipt_duplicate', 'creator_rehearsal', repeat('a',64), repeat('c',64),
      'offer_rehearsal', 1, '{}'::jsonb, TIMESTAMPTZ '2026-12-04 00:00:01+00'
    );
    RAISE EXCEPTION 'duplicate ArticleOffer idempotency key unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO article_offer_versions (
      offer_id, offer_version, content_version, price_minor, currency, territory_codes_json,
      created_by, created_at
    ) VALUES (
      'offer_rehearsal', 2, 'content-v2', 0, 'USD', '["US"]',
      'creator_rehearsal', TIMESTAMPTZ '2026-12-04 00:00:02+00'
    );
    RAISE EXCEPTION 'zero-priced ArticleOffer unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$article_offer_negative_verify$;

SELECT 'W07_SINGLE_ARTICLE_OFFER_POSTGRES18_REHEARSAL_PASS' AS evidence;
ROLLBACK;
