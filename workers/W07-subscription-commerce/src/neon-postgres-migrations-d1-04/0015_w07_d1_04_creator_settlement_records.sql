-- NEON_D1_04_W07_CREATOR_SETTLEMENT_RECORDS_V1
-- PAY-007 immutable commercial evidence only; no Ledger posting or settlement transfer.
-- Target: existing luckread_finance / D1-04; logical owner W07 / PAY-007.
-- Candidate additive migration only. No remote apply, production cutover, Ledger posting or payout.

CREATE TABLE creator_settlement_statements (
  statement_id TEXT NOT NULL CHECK (char_length(statement_id) BETWEEN 1 AND 128),
  statement_version INTEGER NOT NULL CHECK (statement_version > 0),
  license_id TEXT NOT NULL CHECK (char_length(license_id) BETWEEN 1 AND 255),
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  reporting_period TEXT NOT NULL CHECK (reporting_period IN ('DAILY','WEEKLY','MONTHLY','QUARTERLY','ANNUAL','CUSTOM')),
  report_refs JSONB NOT NULL CHECK (jsonb_typeof(report_refs)='array'),
  calculation_refs JSONB NOT NULL CHECK (jsonb_typeof(calculation_refs)='array'),
  allocation_refs JSONB NOT NULL CHECK (jsonb_typeof(allocation_refs)='array'),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  gross_amount_minor NUMERIC(38,0) NOT NULL,
  royalty_amount_minor NUMERIC(38,0) NOT NULL,
  commission_amount_minor NUMERIC(38,0) NOT NULL,
  service_fee_amount_minor NUMERIC(38,0) NOT NULL,
  tax_reference JSONB CHECK (tax_reference IS NULL OR jsonb_typeof(tax_reference)='object'),
  adjustment_amount_minor NUMERIC(38,0) NOT NULL,
  net_amount_minor NUMERIC(38,0) NOT NULL,
  components_snapshot JSONB NOT NULL CHECK (jsonb_typeof(components_snapshot)='array'),
  agreement_version TEXT NOT NULL,
  license_version TEXT NOT NULL,
  pricing_version TEXT NOT NULL,
  calculation_version TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  calculated_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (statement_id, statement_version),
  CHECK (period_end > period_start)
);
CREATE INDEX ix_creator_settlement_statements_license_period
  ON creator_settlement_statements(license_id, period_start, period_end);
CREATE INDEX ix_creator_settlement_statements_statement
  ON creator_settlement_statements(statement_id, statement_version);

CREATE TABLE creator_settlement_reconciliations (
  reconciliation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(reconciliation_id) BETWEEN 1 AND 128),
  statement_id TEXT NOT NULL,
  statement_version INTEGER NOT NULL CHECK (statement_version > 0),
  allocation_refs JSONB NOT NULL CHECK (jsonb_typeof(allocation_refs)='array'),
  ledger_transaction_refs JSONB NOT NULL CHECK (jsonb_typeof(ledger_transaction_refs)='array'),
  result TEXT NOT NULL CHECK (result IN ('MATCHED','VARIANCE','REVIEW_REQUIRED','BLOCKED')),
  variances JSONB NOT NULL CHECK (jsonb_typeof(variances)='array'),
  expected_amount_minor NUMERIC(38,0) NOT NULL,
  observed_amount_minor NUMERIC(38,0) NOT NULL,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  algorithm_version TEXT NOT NULL CHECK (char_length(algorithm_version) BETWEEN 1 AND 128),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  reconciled_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (statement_id, statement_version)
    REFERENCES creator_settlement_statements(statement_id, statement_version)
);
CREATE INDEX ix_creator_settlement_reconciliations_statement
  ON creator_settlement_reconciliations(statement_id, statement_version, reconciled_at);
CREATE INDEX ix_creator_settlement_reconciliations_result
  ON creator_settlement_reconciliations(result, reconciled_at);

CREATE FUNCTION w07_d104_creator_settlement_records_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $pay007$
BEGIN
  RAISE EXCEPTION 'creator settlement statement and reconciliation records are immutable'
    USING ERRCODE='23514';
END;
$pay007$;
CREATE TRIGGER creator_settlement_statements_immutable
  BEFORE UPDATE OR DELETE ON creator_settlement_statements
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_settlement_records_immutable();
CREATE TRIGGER creator_settlement_reconciliations_immutable
  BEFORE UPDATE OR DELETE ON creator_settlement_reconciliations
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_settlement_records_immutable();

COMMENT ON TABLE creator_settlement_statements IS
  'PAY-007 immutable commercial statement snapshot; does not represent Ledger settlement, payment or payout.';
COMMENT ON TABLE creator_settlement_reconciliations IS
  'PAY-007 immutable reconciliation evidence linking statement version, Allocation references and Ledger transaction references; no Ledger writes.';
