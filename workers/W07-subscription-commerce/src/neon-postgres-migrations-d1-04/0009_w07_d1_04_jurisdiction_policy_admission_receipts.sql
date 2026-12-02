-- W07 immutable jurisdiction policy admission evidence.
CREATE TABLE jurisdiction_policy_admission_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL,
  policy_id TEXT NOT NULL REFERENCES jurisdiction_policy_versions(policy_id),
  market_code TEXT NOT NULL,
  product_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  policy_version BIGINT NOT NULL CHECK (policy_version>=1),
  policy_hash TEXT NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}$'),
  policy_decision_id TEXT NOT NULL,
  tax_provider_id TEXT NOT NULL,
  tax_provider_reference TEXT NOT NULL,
  tax_capability_decision_id TEXT NOT NULL,
  psp_provider_id TEXT NOT NULL,
  psp_provider_reference TEXT NOT NULL,
  psp_capability_decision_id TEXT NOT NULL,
  admitted_by_user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  admitted_at TIMESTAMPTZ NOT NULL,
  UNIQUE (policy_id,policy_version),
  UNIQUE (policy_id,idempotency_key),
  CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  CHECK (product_type IN ('PAID_ARTICLE','PAID_VIDEO','MEMBERSHIP','SUBSCRIPTION')),
  CHECK (transaction_type IN ('INITIAL','RENEWAL','UPGRADE','DOWNGRADE','REFUND','DISPUTE'))
);
CREATE INDEX ix_jurisdiction_policy_admission_tuple
  ON jurisdiction_policy_admission_receipts(market_code,product_type,transaction_type,policy_version);
CREATE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_no_update
BEFORE UPDATE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();
CREATE TRIGGER jurisdiction_policy_admission_receipt_no_delete
BEFORE DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();
