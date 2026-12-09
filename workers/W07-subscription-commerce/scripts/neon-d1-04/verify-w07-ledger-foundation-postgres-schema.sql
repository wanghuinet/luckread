BEGIN;
INSERT INTO wallet_accounts(account_id,owner_type,owner_id,account_code,currency,normal_balance,status,created_at,updated_at)
VALUES
 ('pay006_test_debit','PLATFORM','phase7-test','CLEARING','USD','DEBIT','ACTIVE',now(),now()),
 ('pay006_test_credit','CREATOR','phase7-test','CREATOR_PAYABLE','USD','CREDIT','ACTIVE',now(),now());

INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at)
VALUES ('pay006_tx_balanced','TEST','TEST','pay006','pay006-idem-balanced',repeat('a',64),'USD','POSTING',now(),now());
INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
VALUES
 ('pay006_entry_debit','pay006_tx_balanced',1,'pay006_test_debit','DEBIT',1000,'USD','TEST','pay006',now()),
 ('pay006_entry_credit','pay006_tx_balanced',2,'pay006_test_credit','CREDIT',1000,'USD','TEST','pay006',now());
UPDATE ledger_transactions SET status='POSTED',posted_at=now() WHERE transaction_id='pay006_tx_balanced';
INSERT INTO wallet_balance_projections(account_id,currency,debit_total_minor,credit_total_minor,balance_minor,version,rebuilt_at)
VALUES ('pay006_test_debit','USD',1000,0,1000,1,now()),('pay006_test_credit','USD',0,1000,1000,1,now());
DO $$
BEGIN
 IF (SELECT status FROM ledger_transactions WHERE transaction_id='pay006_tx_balanced')<>'POSTED' THEN
   RAISE EXCEPTION 'balanced transaction did not post';
 END IF;
 BEGIN
   UPDATE ledger_entries SET amount_minor=999 WHERE entry_id='pay006_entry_debit';
   RAISE EXCEPTION 'ledger entry update unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   DELETE FROM ledger_entries WHERE entry_id='pay006_entry_credit';
   RAISE EXCEPTION 'ledger entry delete unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   UPDATE ledger_transactions SET source_id='tampered' WHERE transaction_id='pay006_tx_balanced';
   RAISE EXCEPTION 'posted transaction mutation unexpectedly succeeded';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
  BEGIN
    UPDATE wallet_balance_projections SET balance_minor=999,version=version+1,rebuilt_at=now() WHERE account_id='pay006_test_debit';
    RAISE EXCEPTION 'projection drift unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,posted_at)
    VALUES ('pay006_tx_direct_posted','TEST','TEST','pay006','pay006-idem-direct',repeat('c',64),'USD','POSTED',now(),now(),now());
    RAISE EXCEPTION 'direct POSTED transaction insert unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at)
VALUES ('pay006_tx_unbalanced','TEST','TEST','pay006','pay006-idem-unbalanced',repeat('b',64),'USD','POSTING',now(),now());
INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
VALUES
 ('pay006_entry_unbalanced_debit','pay006_tx_unbalanced',1,'pay006_test_debit','DEBIT',1000,'USD','TEST','pay006',now()),
 ('pay006_entry_unbalanced_credit','pay006_tx_unbalanced',2,'pay006_test_credit','CREDIT',999,'USD','TEST','pay006',now());
DO $$
BEGIN
 BEGIN
   UPDATE ledger_transactions SET status='POSTED',posted_at=now() WHERE transaction_id='pay006_tx_unbalanced';
   RAISE EXCEPTION 'unbalanced transaction unexpectedly posted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;

DO $$
BEGIN
  UPDATE wallet_accounts
    SET status='FROZEN',status_version=2,last_status_audit_ref='evt_pay006_freeze',updated_at=clock_timestamp()
    WHERE account_id='pay006_test_credit' AND status='ACTIVE' AND status_version=1;
  IF (SELECT status_version FROM wallet_accounts WHERE account_id='pay006_test_credit')<>2 THEN
    RAISE EXCEPTION 'audited wallet freeze did not advance status version';
  END IF;
  UPDATE wallet_accounts
    SET status='CLOSED',status_version=3,last_status_audit_ref='evt_pay006_close',updated_at=clock_timestamp()
    WHERE account_id='pay006_test_credit' AND status='FROZEN' AND status_version=2;
  BEGIN
    UPDATE wallet_accounts SET status='ACTIVE',status_version=4,last_status_audit_ref='evt_pay006_reopen',updated_at=clock_timestamp()
      WHERE account_id='pay006_test_credit';
    RAISE EXCEPTION 'closed wallet account unexpectedly reopened';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF (SELECT status FROM wallet_accounts WHERE account_id='pay006_test_credit')<>'CLOSED' THEN
    RAISE EXCEPTION 'closed wallet status was not retained';
  END IF;
  BEGIN
    UPDATE wallet_accounts SET status='FROZEN' WHERE account_id='pay006_test_debit';
    RAISE EXCEPTION 'wallet status mutation without version/audit unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO wallet_accounts(account_id,owner_type,owner_id,account_code,currency,normal_balance,status,status_version,last_status_audit_ref,created_at,updated_at)
    VALUES ('pay006_test_invalid_initial','USER','phase7-test','INVALID','USD','DEBIT','FROZEN',1,NULL,now(),now());
    RAISE EXCEPTION 'wallet account with non-ACTIVE initial state unexpectedly inserted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
BEGIN
 IF (SELECT COUNT(*) FROM wallet_accounts WHERE account_id LIKE 'pay006_test_%')<>2 THEN RAISE EXCEPTION 'wallet account fixture missing'; END IF;
 IF (SELECT COUNT(*) FROM ledger_entries WHERE transaction_id LIKE 'pay006_tx_%')<>4 THEN RAISE EXCEPTION 'ledger entries fixture missing'; END IF;
 IF (SELECT COUNT(*) FROM pg_constraint WHERE conrelid IN ('wallet_accounts'::regclass,'ledger_transactions'::regclass,'ledger_entries'::regclass,'wallet_balance_projections'::regclass) AND contype='f')<>0 THEN
   RAISE EXCEPTION 'D1-04 ledger candidate unexpectedly introduced foreign keys';
 END IF;
END $$;
ROLLBACK;
