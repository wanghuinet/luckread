BEGIN;
INSERT INTO creator_settlement_statements
(statement_id,statement_version,license_id,period_start,period_end,reporting_period,report_refs,calculation_refs,allocation_refs,
 currency,gross_amount_minor,royalty_amount_minor,commission_amount_minor,service_fee_amount_minor,tax_reference,
 adjustment_amount_minor,net_amount_minor,components_snapshot,agreement_version,license_version,pricing_version,calculation_version,
 idempotency_key,request_hash,calculated_at,created_at)
VALUES
('pay007_statement_rehearsal',1,'license_rehearsal','2026-11-01T00:00:00Z','2026-12-01T00:00:00Z','MONTHLY',
 '[]','["calc_rehearsal"]','["allocation_rehearsal"]','USD',10000,7000,500,250,NULL,0,9250,
 '[{"component":"ROYALTY","amountMinor":"7000"},{"component":"COMMISSION","amountMinor":"500"}]',
 'agreement-v1','license-v1','pricing-v1','calc-v1','pay007_statement_idem',repeat('a',64),now(),now());
INSERT INTO creator_settlement_reconciliations
(reconciliation_id,statement_id,statement_version,allocation_refs,ledger_transaction_refs,result,variances,
 expected_amount_minor,observed_amount_minor,currency,algorithm_version,idempotency_key,request_hash,reconciled_at,created_at)
VALUES
('pay007_recon_rehearsal','pay007_statement_rehearsal',1,'["allocation_rehearsal"]','["ledger_rehearsal"]',
 'MATCHED','[]',9250,9250,'USD','reconcile-v1','pay007_recon_idem',repeat('b',64),now(),now());
SET CONSTRAINTS ALL IMMEDIATE;
DO $pay007$
BEGIN
  BEGIN
    UPDATE creator_settlement_statements SET net_amount_minor=1 WHERE statement_id='pay007_statement_rehearsal';
    RAISE EXCEPTION 'PAY-007 statement mutation unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM creator_settlement_reconciliations WHERE reconciliation_id='pay007_recon_rehearsal';
    RAISE EXCEPTION 'PAY-007 reconciliation deletion unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO creator_settlement_statements
    (statement_id,statement_version,license_id,period_start,period_end,reporting_period,report_refs,calculation_refs,allocation_refs,
     currency,gross_amount_minor,royalty_amount_minor,commission_amount_minor,service_fee_amount_minor,adjustment_amount_minor,
     net_amount_minor,components_snapshot,agreement_version,license_version,pricing_version,calculation_version,
     idempotency_key,request_hash,calculated_at)
    SELECT statement_id,statement_version+1,license_id,period_start,period_end,reporting_period,report_refs,calculation_refs,allocation_refs,
     currency,gross_amount_minor,royalty_amount_minor,commission_amount_minor,service_fee_amount_minor,adjustment_amount_minor,
     net_amount_minor,components_snapshot,agreement_version,license_version,pricing_version,calculation_version,
     idempotency_key,repeat('c',64),calculated_at
    FROM creator_settlement_statements WHERE statement_id='pay007_statement_rehearsal';
    RAISE EXCEPTION 'PAY-007 duplicate idempotency key unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO creator_settlement_reconciliations
    (reconciliation_id,statement_id,statement_version,allocation_refs,ledger_transaction_refs,result,variances,
     expected_amount_minor,observed_amount_minor,currency,algorithm_version,idempotency_key,request_hash,reconciled_at)
    VALUES ('pay007_recon_mismatch','pay007_statement_rehearsal',1,'["allocation_rehearsal"]','["ledger_rehearsal"]',
     'MATCHED','[]',9250,9249,'USD','reconcile-v1','pay007_recon_mismatch_idem',repeat('d',64),now());
    RAISE EXCEPTION 'PAY-007 MATCHED amount mismatch unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO creator_settlement_reconciliations
    (reconciliation_id,statement_id,statement_version,allocation_refs,ledger_transaction_refs,result,variances,
     expected_amount_minor,observed_amount_minor,currency,algorithm_version,idempotency_key,request_hash,reconciled_at)
    VALUES ('pay007_recon_currency_mismatch','pay007_statement_rehearsal',1,'["allocation_rehearsal"]','["ledger_rehearsal"]',
     'VARIANCE','[]',9250,9249,'EUR','reconcile-v1','pay007_recon_currency_mismatch_idem',repeat('e',64),now());
    RAISE EXCEPTION 'PAY-007 statement currency mismatch unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO creator_settlement_reconciliations
    (reconciliation_id,statement_id,statement_version,allocation_refs,ledger_transaction_refs,result,variances,
     expected_amount_minor,observed_amount_minor,currency,algorithm_version,idempotency_key,request_hash,reconciled_at)
    VALUES ('pay007_recon_expected_mismatch','pay007_statement_rehearsal',1,'["allocation_rehearsal"]','["ledger_rehearsal"]',
     'VARIANCE','[]',9251,9251,'USD','reconcile-v1','pay007_recon_expected_mismatch_idem',repeat('f',64),now());
    RAISE EXCEPTION 'PAY-007 statement net amount mismatch unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $pay007$;
ROLLBACK;
DO $pay007$
BEGIN
 IF EXISTS(SELECT 1 FROM creator_settlement_statements WHERE statement_id='pay007_statement_rehearsal')
 OR EXISTS(SELECT 1 FROM creator_settlement_reconciliations WHERE reconciliation_id='pay007_recon_rehearsal') THEN
  RAISE EXCEPTION 'PAY-007 settlement rehearsal fixtures escaped rollback';
 END IF;
END $pay007$;
