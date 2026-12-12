BEGIN;
INSERT INTO creator_revenue_allocations
(allocation_id,settlement_calculation_id,source_type,source_id,source_reference,idempotency_key,request_hash,
 allocation_version,calculation_version,agreement_version,license_version,pricing_version,royalty_rule_version,
 commission_rule_version,reporting_period,basis_snapshot,rate_snapshot,participants_snapshot,calculated_at,
 currency,payable_base_minor,snapshot_json,state,created_at)
VALUES
('pay007_test_allocation','pay007_test_calc','ORDER','pay007_order','order:pay007_order','pay007_test_idem',repeat('a',64),
 'alloc-v1','calc-v1','agreement-v1','license-v1','pricing-v1','royalty-v1','commission-v1','MONTHLY',
 '{"basis":"ORDER","scope":"order:pay007_order","sourceReference":"order:pay007_order"}',
 '{"royaltyRuleVersion":"royalty-v1","commissionRuleVersion":"commission-v1"}',
 '[{"partyRef":"creator_pay007","shareType":"PERCENTAGE","shareRate":"100/100","basis":"agreement","effectiveFrom":"2026-01-01T00:00:00Z","effectiveTo":null}]',
 now(),'USD',10000,
 '{"settlementCalculationId":"pay007_test_calc","currency":"USD","payableBaseMinor":"10000"}','RECORDED',now());
INSERT INTO creator_revenue_allocation_lines
(allocation_line_id,allocation_id,line_type,beneficiary_id,rule_id,basis,amount_minor,currency,reason,source_reference,created_at)
VALUES
('pay007_test_line_1','pay007_test_allocation','BENEFICIARY','creator_pay007','rule-v1','agreement basis',9000,'USD','creator share','order:pay007_order',now()),
('pay007_test_line_2','pay007_test_allocation','RETAINED',NULL,NULL,NULL,1000,'USD','explicit retained amount','order:pay007_order',now());
INSERT INTO creator_revenue_allocation_events
(event_id,allocation_id,related_allocation_id,event_type,source_type,source_id,source_reference,reason,idempotency_key,request_hash,created_at)
VALUES ('pay007_test_event','pay007_test_allocation',NULL,'REVOKED','ORDER','pay007_order','order:pay007_order',
 'schema verifier lifecycle event','pay007_test_event_idem',repeat('c',64),now());
SET CONSTRAINTS ALL IMMEDIATE;
DO $pay007$
DECLARE allocated NUMERIC; retained NUMERIC;
BEGIN
 SELECT COALESCE(SUM(amount_minor),0) INTO allocated FROM creator_revenue_allocation_lines
  WHERE allocation_id='pay007_test_allocation' AND line_type='BENEFICIARY';
 SELECT COALESCE(SUM(amount_minor),0) INTO retained FROM creator_revenue_allocation_lines
  WHERE allocation_id='pay007_test_allocation' AND line_type='RETAINED';
 IF allocated+retained<>(SELECT payable_base_minor FROM creator_revenue_allocations WHERE allocation_id='pay007_test_allocation') THEN
  RAISE EXCEPTION 'PAY-007 allocation conservation failed';
 END IF;
 BEGIN
  UPDATE creator_revenue_allocations SET state='CHANGED' WHERE allocation_id='pay007_test_allocation';
  RAISE EXCEPTION 'PAY-007 allocation header mutation unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  UPDATE creator_revenue_allocation_events SET reason='changed' WHERE event_id='pay007_test_event';
  RAISE EXCEPTION 'PAY-007 lifecycle event mutation unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  DELETE FROM creator_revenue_allocation_events WHERE event_id='pay007_test_event';
  RAISE EXCEPTION 'PAY-007 lifecycle event deletion unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO creator_revenue_allocation_events
  (event_id,allocation_id,related_allocation_id,event_type,source_type,source_id,source_reference,reason,idempotency_key,request_hash,created_at)
  VALUES ('pay007_test_event_duplicate','pay007_test_allocation',NULL,'REVOKED','ORDER','pay007_order','order:pay007_order',
   'duplicate lifecycle event','pay007_test_event_duplicate_idem',repeat('d',64),now());
  RAISE EXCEPTION 'PAY-007 second lifecycle event unexpectedly succeeded';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 BEGIN
  DELETE FROM creator_revenue_allocation_lines WHERE allocation_line_id='pay007_test_line_1';
  RAISE EXCEPTION 'PAY-007 allocation line deletion unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  INSERT INTO creator_revenue_allocations
  (allocation_id,settlement_calculation_id,source_type,source_id,source_reference,idempotency_key,request_hash,
   allocation_version,calculation_version,agreement_version,license_version,pricing_version,royalty_rule_version,
   commission_rule_version,reporting_period,basis_snapshot,rate_snapshot,participants_snapshot,calculated_at,
   currency,payable_base_minor,snapshot_json,state,created_at)
  SELECT 'pay007_test_duplicate','pay007_test_calc_2',source_type,source_id,source_reference,idempotency_key,repeat('b',64),
   allocation_version,calculation_version,agreement_version,license_version,pricing_version,royalty_rule_version,
   commission_rule_version,reporting_period,basis_snapshot,rate_snapshot,participants_snapshot,calculated_at,
   currency,payable_base_minor,snapshot_json,'RECORDED',now()
  FROM creator_revenue_allocations WHERE allocation_id='pay007_test_allocation';
  RAISE EXCEPTION 'PAY-007 duplicate idempotency key unexpectedly succeeded';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
END $pay007$;
ROLLBACK;
DO $pay007$
BEGIN
 IF EXISTS(SELECT 1 FROM creator_revenue_allocations WHERE allocation_id='pay007_test_allocation')
 OR EXISTS(SELECT 1 FROM creator_revenue_allocation_lines WHERE allocation_id='pay007_test_allocation')
 OR EXISTS(SELECT 1 FROM creator_revenue_allocation_events WHERE allocation_id='pay007_test_allocation') THEN
  RAISE EXCEPTION 'PAY-007 rehearsal fixture escaped rollback';
 END IF;
END $pay007$;
