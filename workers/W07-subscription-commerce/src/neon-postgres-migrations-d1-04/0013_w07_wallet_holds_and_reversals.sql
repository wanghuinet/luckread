-- NEON_D1_04_W07_WALLET_HOLDS_AND_REVERSALS_V1
-- Candidate only. Disposable PostgreSQL rehearsal; never production-applied here.
-- Holds reserve available normal-side balance without creating ledger facts.
-- Capture posts immutable double-entry facts and closes the hold in one transaction.
-- Reversals are compensating immutable ledger transactions; originals remain untouched.

ALTER TABLE ledger_transactions
  ADD COLUMN reversal_of_transaction_id TEXT
  CHECK (reversal_of_transaction_id IS NULL OR char_length(reversal_of_transaction_id) BETWEEN 1 AND 128);
CREATE UNIQUE INDEX uq_ledger_transactions_reversal_of
  ON ledger_transactions(reversal_of_transaction_id)
  WHERE reversal_of_transaction_id IS NOT NULL;

CREATE TABLE wallet_holds (
  hold_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(hold_id) BETWEEN 1 AND 128),
  account_id TEXT NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 128),
  source_type TEXT NOT NULL CHECK (char_length(source_type) BETWEEN 1 AND 64),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 255),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason_code TEXT NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  status TEXT NOT NULL CHECK (status IN ('HELD','RELEASED','CAPTURED')),
  status_version BIGINT NOT NULL DEFAULT 1 CHECK (status_version>=1),
  capture_transaction_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  terminal_at TIMESTAMPTZ,
  CHECK ((status='HELD' AND status_version=1 AND capture_transaction_id IS NULL AND terminal_at IS NULL)
      OR (status='RELEASED' AND status_version=2 AND capture_transaction_id IS NULL AND terminal_at IS NOT NULL)
      OR (status='CAPTURED' AND status_version=2 AND capture_transaction_id IS NOT NULL AND terminal_at IS NOT NULL))
);
CREATE INDEX ix_wallet_holds_account_status ON wallet_holds(account_id,status,created_at,hold_id);

CREATE FUNCTION w07_d104_hold_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  account_currency TEXT;
  available_balance NUMERIC;
  active_holds NUMERIC;
  capture_status TEXT;
  capture_currency TEXT;
  original_status TEXT;
  original_reversal TEXT;
  original_count BIGINT;
  mismatch_count BIGINT;
BEGIN
  IF TG_TABLE_NAME='wallet_holds' THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'wallet holds are retained' USING ERRCODE='23514';
    END IF;
    IF TG_OP='INSERT' THEN
      SELECT a.currency,p.balance_minor INTO account_currency,available_balance
        FROM public.wallet_accounts a
        INNER JOIN public.wallet_balance_projections p ON p.account_id=a.account_id
        WHERE a.account_id=NEW.account_id AND a.status='ACTIVE'
        FOR UPDATE OF a,p;
      IF NOT FOUND OR account_currency<>NEW.currency THEN
        RAISE EXCEPTION 'hold requires active same-currency wallet account and projection' USING ERRCODE='23514';
      END IF;
      SELECT COALESCE(SUM(amount_minor),0) INTO active_holds
        FROM public.wallet_holds WHERE account_id=NEW.account_id AND status='HELD';
      IF available_balance-active_holds<NEW.amount_minor THEN
        RAISE EXCEPTION 'wallet hold exceeds available normal-side balance' USING ERRCODE='23514';
      END IF;
      IF NEW.status<>'HELD' OR NEW.status_version<>1 OR NEW.terminal_at IS NOT NULL
        OR NEW.capture_transaction_id IS NOT NULL THEN
        RAISE EXCEPTION 'new wallet hold must begin HELD' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD.status<>'HELD' OR NEW.status NOT IN ('RELEASED','CAPTURED')
      OR NEW.status_version<>OLD.status_version+1
      OR NEW.hold_id IS DISTINCT FROM OLD.hold_id
      OR NEW.account_id IS DISTINCT FROM OLD.account_id
      OR NEW.source_type IS DISTINCT FROM OLD.source_type
      OR NEW.source_id IS DISTINCT FROM OLD.source_id
      OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
      OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
      OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
      OR NEW.currency IS DISTINCT FROM OLD.currency
      OR NEW.reason_code IS DISTINCT FROM OLD.reason_code
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.updated_at<=OLD.updated_at
      OR NEW.terminal_at IS NULL THEN
      RAISE EXCEPTION 'wallet hold identity is immutable and only HELD can terminate' USING ERRCODE='23514';
    END IF;
    IF (NEW.status='RELEASED' AND NEW.capture_transaction_id IS NOT NULL)
      OR (NEW.status='CAPTURED' AND NEW.capture_transaction_id IS NULL) THEN
      RAISE EXCEPTION 'wallet hold terminal reference mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.status='CAPTURED' THEN
      SELECT status,currency INTO capture_status,capture_currency
        FROM public.ledger_transactions WHERE transaction_id=NEW.capture_transaction_id;
      IF capture_status IS DISTINCT FROM 'POSTED' OR capture_currency IS DISTINCT FROM NEW.currency
        OR NOT EXISTS (
          SELECT 1 FROM public.ledger_entries e
          INNER JOIN public.wallet_accounts a ON a.account_id=e.account_id
          WHERE e.transaction_id=NEW.capture_transaction_id AND e.account_id=NEW.account_id
            AND e.currency=NEW.currency
            AND e.direction=CASE a.normal_balance WHEN 'CREDIT' THEN 'DEBIT' ELSE 'CREDIT' END
            AND e.amount_minor=NEW.amount_minor
        ) THEN
        RAISE EXCEPTION 'captured hold requires matching posted ledger transaction' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME='ledger_transactions' AND TG_OP='INSERT'
    AND ((NEW.transaction_type='REVERSAL' AND NEW.reversal_of_transaction_id IS NULL)
      OR (NEW.transaction_type<>'REVERSAL' AND NEW.reversal_of_transaction_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'REVERSAL transactions require exactly one original transaction link' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='ledger_transactions' AND TG_OP='INSERT' AND NEW.reversal_of_transaction_id IS NOT NULL THEN
    SELECT status INTO original_status FROM public.ledger_transactions
      WHERE transaction_id=NEW.reversal_of_transaction_id;
    IF original_status IS DISTINCT FROM 'POSTED' THEN
      RAISE EXCEPTION 'reversal requires an existing posted original transaction' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_TABLE_NAME='ledger_transactions' AND TG_OP='UPDATE'
    AND NEW.status='POSTED' AND OLD.status='POSTING'
    AND NEW.reversal_of_transaction_id IS NOT NULL THEN
    SELECT COUNT(*) INTO original_count FROM public.ledger_entries
      WHERE transaction_id=NEW.reversal_of_transaction_id;
    SELECT COUNT(*) INTO mismatch_count
      FROM public.ledger_entries original
      WHERE original.transaction_id=NEW.reversal_of_transaction_id
        AND NOT EXISTS (
          SELECT 1 FROM public.ledger_entries reversal
          WHERE reversal.transaction_id=NEW.transaction_id
            AND reversal.account_id=original.account_id
            AND reversal.direction=CASE original.direction WHEN 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END
            AND reversal.amount_minor=original.amount_minor
            AND reversal.currency=original.currency
        );
    IF original_count<2 OR mismatch_count<>0 OR
      (SELECT COUNT(*) FROM public.ledger_entries WHERE transaction_id=NEW.transaction_id)<>original_count THEN
      RAISE EXCEPTION 'reversal entries must exactly compensate original posted entries' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER wallet_holds_guard BEFORE INSERT OR UPDATE OR DELETE ON wallet_holds
  FOR EACH ROW EXECUTE FUNCTION w07_d104_hold_guard();
CREATE TRIGGER ledger_reversal_guard BEFORE INSERT OR UPDATE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION w07_d104_hold_guard();
