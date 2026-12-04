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

SELECT 'D1_04_SINGLE_ARTICLE_ORDER_LINE_TYPE_OK' AS result;
