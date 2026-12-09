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
 UPDATE ledger_transactions SET status='REJECTED' WHERE transaction_id='pay006_tx_unbalanced' AND status='POSTING';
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

-- Hold reserve/release and atomic capture are exercised against the same candidate schema.
INSERT INTO wallet_accounts(account_id,owner_type,owner_id,account_code,currency,normal_balance,status,created_at,updated_at)
VALUES ('pay006_test_hold','CREATOR','phase7-test','HOLD_SOURCE','USD','CREDIT','ACTIVE',now(),now());
INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at)
VALUES ('pay006_tx_fund_hold','TEST_FUNDING','TEST','hold_fixture','pay006-fund-hold',repeat('6',64),'USD','POSTING',now(),now());
INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
VALUES
 ('pay006_fund_debit','pay006_tx_fund_hold',1,'pay006_test_debit','DEBIT',1000,'USD','TEST','hold_fixture',now()),
 ('pay006_fund_credit','pay006_tx_fund_hold',2,'pay006_test_hold','CREDIT',1000,'USD','TEST','hold_fixture',now());
UPDATE wallet_balance_projections SET debit_total_minor=debit_total_minor+1000,balance_minor=balance_minor+1000,version=version+1,rebuilt_at=clock_timestamp()
WHERE account_id='pay006_test_debit';
INSERT INTO wallet_balance_projections(account_id,currency,debit_total_minor,credit_total_minor,balance_minor,version,rebuilt_at)
VALUES ('pay006_test_hold','USD',0,1000,1000,1,clock_timestamp());
UPDATE ledger_transactions SET status='POSTED',posted_at=clock_timestamp() WHERE transaction_id='pay006_tx_fund_hold';

INSERT INTO wallet_holds(hold_id,account_id,source_type,source_id,idempotency_key,request_hash,amount_minor,currency,reason_code,status,status_version,created_at,updated_at)
VALUES ('pay006_hold_release','pay006_test_hold','PAYOUT','payout_release','pay006-hold-release',repeat('d',64),100,'USD','PAYOUT_REVIEW','HELD',1,now(),now());
UPDATE wallet_holds SET status='RELEASED',status_version=2,updated_at=clock_timestamp(),terminal_at=clock_timestamp()
WHERE hold_id='pay006_hold_release' AND status='HELD';

INSERT INTO wallet_holds(hold_id,account_id,source_type,source_id,idempotency_key,request_hash,amount_minor,currency,reason_code,status,status_version,created_at,updated_at)
VALUES ('pay006_hold_capture','pay006_test_hold','PAYOUT','payout_capture','pay006-hold-capture',repeat('e',64),400,'USD','PAYOUT_REVIEW','HELD',1,now(),now());
DO $$
BEGIN
  BEGIN
    INSERT INTO wallet_holds(hold_id,account_id,source_type,source_id,idempotency_key,request_hash,amount_minor,currency,reason_code,status,status_version,created_at,updated_at)
    VALUES ('pay006_hold_overdraw','pay006_test_hold','PAYOUT','payout_overdraw','pay006-hold-overdraw',repeat('7',64),601,'USD','PAYOUT_REVIEW','HELD',1,now(),now());
    RAISE EXCEPTION 'wallet hold exceeding available balance unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at)
VALUES ('pay006_tx_capture','PAYOUT_CAPTURE','PAYOUT','payout_capture','pay006-capture-idem',repeat('f',64),'USD','POSTING',now(),now());
INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
VALUES
 ('pay006_capture_debit','pay006_tx_capture',1,'pay006_test_hold','DEBIT',400,'USD','PAYOUT','payout_capture',now()),
 ('pay006_capture_credit','pay006_tx_capture',2,'pay006_test_debit','CREDIT',400,'USD','PAYOUT','payout_capture',now());
UPDATE wallet_balance_projections SET debit_total_minor=debit_total_minor+400,balance_minor=balance_minor-400,version=version+1,rebuilt_at=clock_timestamp()
WHERE account_id='pay006_test_hold';
UPDATE wallet_balance_projections SET credit_total_minor=credit_total_minor+400,balance_minor=balance_minor-400,version=version+1,rebuilt_at=clock_timestamp()
WHERE account_id='pay006_test_debit';
UPDATE ledger_transactions SET status='POSTED',posted_at=clock_timestamp() WHERE transaction_id='pay006_tx_capture';
UPDATE wallet_holds SET status='CAPTURED',status_version=2,capture_transaction_id='pay006_tx_capture',updated_at=clock_timestamp(),terminal_at=clock_timestamp()
WHERE hold_id='pay006_hold_capture' AND status='HELD';

-- A reversal is a new immutable transaction with exact opposite lines.
INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id)
VALUES ('pay006_tx_reversal','REVERSAL','LEDGER_TRANSACTION','pay006_tx_balanced','pay006-reversal-idem',repeat('9',64),'USD','POSTING',now(),now(),'pay006_tx_balanced');
INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
VALUES
 ('pay006_reversal_credit','pay006_tx_reversal',1,'pay006_test_debit','CREDIT',1000,'USD','LEDGER_TRANSACTION','pay006_tx_balanced',now()),
 ('pay006_reversal_debit','pay006_tx_reversal',2,'pay006_test_credit','DEBIT',1000,'USD','LEDGER_TRANSACTION','pay006_tx_balanced',now());
UPDATE wallet_balance_projections SET credit_total_minor=credit_total_minor+1000,balance_minor=balance_minor-1000,version=version+1,rebuilt_at=clock_timestamp()
WHERE account_id='pay006_test_debit';
UPDATE wallet_balance_projections SET debit_total_minor=debit_total_minor+1000,balance_minor=balance_minor-1000,version=version+1,rebuilt_at=clock_timestamp()
WHERE account_id='pay006_test_credit';
UPDATE ledger_transactions SET status='POSTED',posted_at=clock_timestamp() WHERE transaction_id='pay006_tx_reversal';

DO $$
BEGIN
 IF (SELECT status FROM wallet_holds WHERE hold_id='pay006_hold_release')<>'RELEASED' THEN RAISE EXCEPTION 'wallet hold release failed'; END IF;
 IF (SELECT status FROM wallet_holds WHERE hold_id='pay006_hold_capture')<>'CAPTURED' THEN RAISE EXCEPTION 'wallet hold capture failed'; END IF;
 IF (SELECT capture_transaction_id FROM wallet_holds WHERE hold_id='pay006_hold_capture')<>'pay006_tx_capture' THEN RAISE EXCEPTION 'wallet hold capture link missing'; END IF;
 IF (SELECT status FROM ledger_transactions WHERE transaction_id='pay006_tx_reversal')<>'POSTED' THEN RAISE EXCEPTION 'compensating reversal did not post'; END IF;
 BEGIN
   UPDATE wallet_holds SET amount_minor=101 WHERE hold_id='pay006_hold_release';
   RAISE EXCEPTION 'wallet hold immutable amount unexpectedly changed';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
   INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id)
   VALUES ('pay006_tx_bad_reversal','REVERSAL','LEDGER_TRANSACTION','pay006_tx_balanced','pay006-reversal-bad',repeat('8',64),'USD','POSTING',now(),now(),'pay006_tx_balanced');
   INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at)
   VALUES ('pay006_bad_reverse_1','pay006_tx_bad_reversal',1,'pay006_test_debit','CREDIT',999,'USD','LEDGER_TRANSACTION','pay006_tx_balanced',now()),
          ('pay006_bad_reverse_2','pay006_tx_bad_reversal',2,'pay006_test_credit','DEBIT',1000,'USD','LEDGER_TRANSACTION','pay006_tx_balanced',now());
   UPDATE ledger_transactions SET status='POSTED',posted_at=clock_timestamp() WHERE transaction_id='pay006_tx_bad_reversal';
   RAISE EXCEPTION 'second full reversal unexpectedly inserted';
 EXCEPTION WHEN unique_violation OR check_violation THEN NULL;
 END;
END $$;

DO $$
BEGIN
 IF (SELECT COUNT(*) FROM wallet_accounts WHERE account_id LIKE 'pay006_test_%')<>3 THEN RAISE EXCEPTION 'wallet account fixture missing'; END IF;
 IF (SELECT COUNT(*) FROM ledger_entries WHERE transaction_id LIKE 'pay006_tx_%')<>10 THEN RAISE EXCEPTION 'ledger entries fixture missing'; END IF;
 IF (SELECT COUNT(*) FROM pg_constraint WHERE conrelid IN ('wallet_accounts'::regclass,'ledger_transactions'::regclass,'ledger_entries'::regclass,'wallet_balance_projections'::regclass,'wallet_holds'::regclass) AND contype='f')<>0 THEN
   RAISE EXCEPTION 'D1-04 ledger candidate unexpectedly introduced foreign keys';
 END IF;
END $$;
ROLLBACK;
