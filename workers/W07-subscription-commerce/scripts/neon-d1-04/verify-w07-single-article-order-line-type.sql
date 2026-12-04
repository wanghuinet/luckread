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

BEGIN;
INSERT INTO order_lines (
  order_line_id, order_id, item_type, item_ref, item_version, quantity,
  unit_amount_minor, line_subtotal_minor, line_discount_minor, line_tax_minor,
  line_total_minor, item_snapshot_json, created_at
) VALUES (
  'single-article-type-fixture', 'single-article-type-order', 'SINGLE_ARTICLE',
  'aof_' || repeat('a',64), '1', 1, 100, 100, 0, 0, 100,
  '{"sourceType":"SINGLE_CONTENT_PURCHASE","entitlementKey":"content.purchase"}',
  TIMESTAMPTZ '2026-12-01T00:00:00Z'
);
ROLLBACK;

SELECT 'D1_04_SINGLE_ARTICLE_ORDER_LINE_TYPE_OK' AS result;
