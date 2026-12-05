DO $$
DECLARE
  definition text;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO definition
    FROM pg_constraint c
    JOIN pg_class t ON t.oid=c.conrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace
   WHERE n.nspname=current_schema()
     AND t.relname='order_lines'
     AND c.conname='order_lines_item_type_check'
     AND c.contype='c';
  IF definition IS NULL OR position('SINGLE_ARTICLE' IN definition)=0 THEN
    RAISE EXCEPTION 'D1_04_SINGLE_ARTICLE_ORDER_LINE_TYPE_NOT_ADMITTED';
  END IF;
  IF (SELECT count(*) FROM pg_constraint c
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname=current_schema() AND t.relname='order_lines'
        AND c.conname='order_lines_item_type_check' AND c.contype='c') <> 1 THEN
    RAISE EXCEPTION 'D1_04_ORDER_LINE_TYPE_CONSTRAINT_NOT_UNIQUE';
  END IF;
END $$;

-- Exercise the real PostgreSQL CHECK/trigger/column path with a disposable
-- paid-article Order and OrderLine. Roll back every fixture row afterwards.
BEGIN;

INSERT INTO order_create_idempotency (
  id, customer_id, operation_key, idempotency_key, request_hash, state,
  response_status, response_json, created_at, expires_at
) VALUES (
  'single-article-schema-proof-idem',
  'single-article-schema-proof-buyer',
  'POST /v1/commerce/orders',
  'single-article-schema-proof-key',
  repeat('a', 64),
  'COMPLETED',
  201,
  jsonb_build_object('orderId', 'single-article-schema-proof-order'),
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP + INTERVAL '1 day'
);

INSERT INTO orders (
  order_id, customer_id, status, version, currency,
  subtotal_minor, discount_minor, tax_minor, total_minor,
  created_at, updated_at
) VALUES (
  'single-article-schema-proof-order',
  'single-article-schema-proof-buyer',
  'PENDING_PAYMENT',
  1,
  'USD',
  499,
  0,
  0,
  499,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);

INSERT INTO order_lines (
  order_line_id, order_id, item_type, item_ref, item_version,
  quantity, unit_amount_minor, line_subtotal_minor,
  line_discount_minor, line_tax_minor, line_total_minor,
  item_snapshot_json, created_at
) VALUES (
  'single-article-schema-proof-line',
  'single-article-schema-proof-order',
  'SINGLE_ARTICLE',
  'aof_' || repeat('a', 64),
  '1',
  1,
  499,
  499,
  0,
  0,
  499,
  jsonb_build_object(
    'sourceType', 'SINGLE_CONTENT_PURCHASE',
    'entitlementKey', 'content.purchase',
    'contentId', 'single-article-schema-proof-content'
  ),
  CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_lines
     WHERE order_line_id='single-article-schema-proof-line'
       AND item_type='SINGLE_ARTICLE'
       AND item_ref='aof_' || repeat('a', 64)
  ) THEN
    RAISE EXCEPTION 'D1_04_SINGLE_ARTICLE_ORDER_LINE_INSERT_NOT_VISIBLE';
  END IF;
END $$;

ROLLBACK;

SELECT 'D1_04_SINGLE_ARTICLE_ORDER_LINE_TYPE_AND_INSERT_OK' AS result;
