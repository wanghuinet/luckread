-- NEON_D1_04_W07_LEDGER_FOUNDATION_V1
-- Target: luckread_finance (D1-04), PostgreSQL 18; logical owner W07 / PAY-006.
-- Additive candidate after existing D1-04 migration order 1000.
-- No production DDL or cutover is authorized. No cross-domain foreign keys.
-- Financial amounts are positive integer minor units; currency is mandatory.
-- Posted ledger transactions and entries are immutable. Corrections require compensating transactions.

CREATE TABLE wallet_accounts (
  account_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 128),
  owner_type TEXT NOT NULL CHECK (owner_type IN ('PLATFORM','CREATOR','ORGANIZATION','MCN','USER','PROVIDER')),
  owner_id TEXT NOT NULL CHECK (char_length(owner_id) BETWEEN 1 AND 256),
  account_code TEXT NOT NULL CHECK (char_length(account_code) BETWEEN 1 AND 64),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  normal_balance TEXT NOT NULL CHECK (normal_balance IN ('DEBIT','CREDIT')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','FROZEN','SUSPENDED','CLOSED')),
  status_version BIGINT NOT NULL DEFAULT 1 CHECK (status_version>=1),
  last_status_audit_ref TEXT CHECK (last_status_audit_ref IS NULL OR char_length(last_status_audit_ref) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at),
  CONSTRAINT uq_wallet_accounts_owner_code_currency UNIQUE (owner_type,owner_id,account_code,currency)
);
CREATE INDEX ix_wallet_accounts_owner_status ON wallet_accounts(owner_type,owner_id,status,account_id);

CREATE TABLE ledger_transactions (
  transaction_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(transaction_id) BETWEEN 1 AND 128),
  transaction_type TEXT NOT NULL CHECK (char_length(transaction_type) BETWEEN 1 AND 64),
  source_type TEXT NOT NULL CHECK (char_length(source_type) BETWEEN 1 AND 64),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 255),
  idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL CHECK (status IN ('POSTING','POSTED','REJECTED')),
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  posted_at TIMESTAMPTZ,
  CONSTRAINT uq_ledger_transactions_idempotency UNIQUE (idempotency_key),
  CHECK ((status='POSTED' AND posted_at IS NOT NULL) OR (status<>'POSTED' AND posted_at IS NULL))
);
CREATE INDEX ix_ledger_transactions_source ON ledger_transactions(source_type,source_id,created_at,transaction_id);
CREATE INDEX ix_ledger_transactions_posted ON ledger_transactions(status,posted_at,transaction_id);

CREATE TABLE ledger_entries (
  entry_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(entry_id) BETWEEN 1 AND 160),
  transaction_id TEXT NOT NULL CHECK (char_length(transaction_id) BETWEEN 1 AND 128),
  sequence_no INTEGER NOT NULL CHECK (sequence_no BETWEEN 1 AND 100),
  account_id TEXT NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 128),
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT','CREDIT')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  source_type TEXT NOT NULL CHECK (char_length(source_type) BETWEEN 1 AND 64),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 255),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT uq_ledger_entries_transaction_sequence UNIQUE (transaction_id,sequence_no)
);
CREATE INDEX ix_ledger_entries_account_created ON ledger_entries(account_id,created_at,entry_id);
CREATE INDEX ix_ledger_entries_transaction ON ledger_entries(transaction_id,sequence_no);
CREATE INDEX ix_ledger_entries_source ON ledger_entries(source_type,source_id,created_at);

CREATE TABLE wallet_balance_projections (
  account_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(account_id) BETWEEN 1 AND 128),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  debit_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (debit_total_minor >= 0),
  credit_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (credit_total_minor >= 0),
  balance_minor BIGINT NOT NULL,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  rebuilt_at TIMESTAMPTZ NOT NULL
);

CREATE FUNCTION w07_d104_ledger_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  txn public.ledger_transactions%ROWTYPE;
  debit_total NUMERIC;
  credit_total NUMERIC;
  entry_count BIGINT;
  account_normal_balance TEXT;
BEGIN
  CASE TG_ARGV[0]
    WHEN 'entry_insert_guard' THEN
      SELECT * INTO txn FROM public.ledger_transactions WHERE transaction_id=NEW.transaction_id FOR UPDATE;
      IF NOT FOUND OR txn.status<>'POSTING' OR txn.currency<>NEW.currency
        OR txn.source_type<>NEW.source_type OR txn.source_id<>NEW.source_id THEN
        RAISE EXCEPTION 'ledger entry requires matching POSTING transaction' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.wallet_accounts a WHERE a.account_id=NEW.account_id AND a.currency=NEW.currency AND a.status='ACTIVE') THEN
        RAISE EXCEPTION 'ledger entry requires active same-currency account' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    WHEN 'entry_immutable' THEN
      RAISE EXCEPTION 'ledger entries are immutable and retained' USING ERRCODE='23514';
    WHEN 'transaction_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.status<>'POSTING' OR NEW.posted_at IS NOT NULL THEN
          RAISE EXCEPTION 'ledger transaction must begin in POSTING state' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
      END IF;
      IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'ledger transactions are retained' USING ERRCODE='23514';
      END IF;
      IF OLD.status='POSTED' THEN
        RAISE EXCEPTION 'posted ledger transaction is immutable' USING ERRCODE='23514';
      END IF;
      IF NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
        OR NEW.transaction_type IS DISTINCT FROM OLD.transaction_type
        OR NEW.source_type IS DISTINCT FROM OLD.source_type
        OR NEW.source_id IS DISTINCT FROM OLD.source_id
        OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
        OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
        OR NEW.currency IS DISTINCT FROM OLD.currency
        OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'ledger transaction identity is immutable' USING ERRCODE='23514';
      END IF;
      IF NEW.status='POSTED' AND OLD.status='POSTING' THEN
        SELECT COALESCE(SUM(amount_minor) FILTER (WHERE direction='DEBIT'),0),
               COALESCE(SUM(amount_minor) FILTER (WHERE direction='CREDIT'),0),COUNT(*)
          INTO debit_total,credit_total,entry_count
          FROM public.ledger_entries WHERE transaction_id=NEW.transaction_id;
        IF entry_count<2 OR debit_total<>credit_total OR debit_total<=0 THEN
          RAISE EXCEPTION 'ledger transaction must contain balanced double-entry facts' USING ERRCODE='23514';
        END IF;
      ELSIF NEW.status NOT IN (OLD.status,'REJECTED') THEN
        RAISE EXCEPTION 'invalid ledger transaction state transition' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    WHEN 'account_identity_guard' THEN
      IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'wallet accounts are retained; close the account instead' USING ERRCODE='23514';
      END IF;
      IF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.owner_type IS DISTINCT FROM OLD.owner_type
        OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.account_code IS DISTINCT FROM OLD.account_code
        OR NEW.currency IS DISTINCT FROM OLD.currency OR NEW.normal_balance IS DISTINCT FROM OLD.normal_balance
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'wallet account identity is immutable' USING ERRCODE='23514';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NEW.status_version<>OLD.status_version+1 OR NEW.last_status_audit_ref IS NULL
          OR NEW.last_status_audit_ref=OLD.last_status_audit_ref
          OR NEW.last_status_audit_ref !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}
    WHEN 'projection_guard' THEN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'balance projection must be rebuilt, not deleted' USING ERRCODE='23514'; END IF;
      SELECT normal_balance INTO account_normal_balance
        FROM public.wallet_accounts WHERE account_id=NEW.account_id AND currency=NEW.currency;
      IF NOT FOUND THEN RAISE EXCEPTION 'projection requires a matching wallet account' USING ERRCODE='23514'; END IF;
      SELECT COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='DEBIT'),0),
             COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='CREDIT'),0)
        INTO debit_total,credit_total
        FROM public.ledger_entries e
        INNER JOIN public.ledger_transactions t ON t.transaction_id=e.transaction_id
        WHERE e.account_id=NEW.account_id AND e.currency=NEW.currency AND t.status IN ('POSTING','POSTED');
      IF NEW.debit_total_minor<>debit_total OR NEW.credit_total_minor<>credit_total
        OR NEW.balance_minor<>(CASE WHEN account_normal_balance='DEBIT' THEN debit_total-credit_total ELSE credit_total-debit_total END) THEN
        RAISE EXCEPTION 'balance projection must equal its ledger-derived totals' USING ERRCODE='23514';
      END IF;
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN RAISE EXCEPTION 'new balance projection must start at version one' USING ERRCODE='23514'; END IF;
      ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.currency IS DISTINCT FROM OLD.currency
        OR NEW.debit_total_minor<OLD.debit_total_minor OR NEW.credit_total_minor<OLD.credit_total_minor
        OR NEW.version<>OLD.version+1 OR NEW.rebuilt_at<=OLD.rebuilt_at THEN
        RAISE EXCEPTION 'balance projection update must be monotonic and versioned' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
  END CASE;
  RAISE EXCEPTION 'unknown ledger guard operation' USING ERRCODE='23514';
END $$;

CREATE TRIGGER ledger_entries_insert_guard BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('entry_insert_guard');
CREATE TRIGGER ledger_entries_immutable BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('entry_immutable');
CREATE TRIGGER ledger_transactions_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('transaction_guard');
CREATE TRIGGER wallet_accounts_identity_guard BEFORE UPDATE OR DELETE ON wallet_accounts
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('account_identity_guard');
CREATE TRIGGER wallet_balance_projection_guard BEFORE INSERT OR UPDATE OR DELETE ON wallet_balance_projections
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('projection_guard');
 THEN
          RAISE EXCEPTION 'wallet status change requires a new version and durable audit reference' USING ERRCODE='23514';
        END IF;
        IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('FROZEN','SUSPENDED','CLOSED'))
          OR (OLD.status='FROZEN' AND NEW.status IN ('ACTIVE','SUSPENDED','CLOSED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('ACTIVE','CLOSED'))) THEN
          RAISE EXCEPTION 'invalid wallet account status transition' USING ERRCODE='23514';
        END IF;
      ELSIF NEW.status_version<>OLD.status_version OR NEW.last_status_audit_ref IS DISTINCT FROM OLD.last_status_audit_ref THEN
        RAISE EXCEPTION 'wallet status version and audit reference change only with status' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    WHEN 'projection_guard' THEN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'balance projection must be rebuilt, not deleted' USING ERRCODE='23514'; END IF;
      SELECT normal_balance INTO account_normal_balance
        FROM public.wallet_accounts WHERE account_id=NEW.account_id AND currency=NEW.currency;
      IF NOT FOUND THEN RAISE EXCEPTION 'projection requires a matching wallet account' USING ERRCODE='23514'; END IF;
      SELECT COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='DEBIT'),0),
             COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='CREDIT'),0)
        INTO debit_total,credit_total
        FROM public.ledger_entries e
        INNER JOIN public.ledger_transactions t ON t.transaction_id=e.transaction_id
        WHERE e.account_id=NEW.account_id AND e.currency=NEW.currency AND t.status IN ('POSTING','POSTED');
      IF NEW.debit_total_minor<>debit_total OR NEW.credit_total_minor<>credit_total
        OR NEW.balance_minor<>(CASE WHEN account_normal_balance='DEBIT' THEN debit_total-credit_total ELSE credit_total-debit_total END) THEN
        RAISE EXCEPTION 'balance projection must equal its ledger-derived totals' USING ERRCODE='23514';
      END IF;
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN RAISE EXCEPTION 'new balance projection must start at version one' USING ERRCODE='23514'; END IF;
      ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.currency IS DISTINCT FROM OLD.currency
        OR NEW.debit_total_minor<OLD.debit_total_minor OR NEW.credit_total_minor<OLD.credit_total_minor
        OR NEW.version<>OLD.version+1 OR NEW.rebuilt_at<=OLD.rebuilt_at THEN
        RAISE EXCEPTION 'balance projection update must be monotonic and versioned' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
  END CASE;
  RAISE EXCEPTION 'unknown ledger guard operation' USING ERRCODE='23514';
END $$;

CREATE TRIGGER ledger_entries_insert_guard BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('entry_insert_guard');
CREATE TRIGGER ledger_entries_immutable BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('entry_immutable');
CREATE TRIGGER ledger_transactions_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('transaction_guard');
CREATE TRIGGER wallet_accounts_identity_guard BEFORE UPDATE OR DELETE ON wallet_accounts
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('account_identity_guard');
CREATE TRIGGER wallet_balance_projection_guard BEFORE INSERT OR UPDATE OR DELETE ON wallet_balance_projections
  FOR EACH ROW EXECUTE FUNCTION w07_d104_ledger_guard('projection_guard');
