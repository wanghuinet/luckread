BEGIN;

ALTER TABLE order_lines
  DROP CONSTRAINT order_lines_item_type_check;

ALTER TABLE order_lines
  ADD CONSTRAINT order_lines_item_type_check
  CHECK (item_type IN ('CONTENT','SINGLE_ARTICLE','MEMBERSHIP_PLAN','DIGITAL_GOOD','BUNDLE'));

COMMIT;
