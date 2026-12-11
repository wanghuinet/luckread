-- NEON_D1_04_W07_CREATOR_REVENUE_ALLOCATION_V1
-- Target: existing luckread_finance / D1-04; logical owner W07 / PAY-007.
-- Candidate additive migration only. No remote apply, production cutover, payout or ledger posting.
-- Stores immutable, pre-calculated allocation snapshots; it does not invent rates or calculate tax/FX.

CREATE TABLE creator_revenue_allocations (
  allocation_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(allocation_id) BETWEEN 1 AND 128),
  settlement_calculation_id TEXT NOT NULL UNIQUE CHECK (char_length(settlement_calculation_id) BETWEEN 1 AND 128),
  source_type TEXT NOT NULL CHECK (source_type IN ('ORDER','PAYMENT','USAGE','SALES','CAMPAIGN','DISTRIBUTION','ROYALTY_REPORT','REVENUE_SHARE_REPORT')),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 255),
  source_reference TEXT NOT NULL CHECK (char_length(source_reference) BETWEEN 1 AND 512),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  allocation_version TEXT NOT NULL CHECK (char_length(allocation_version) BETWEEN 1 AND 128),
  calculation_version TEXT NOT NULL CHECK (char_length(calculation_version) BETWEEN 1 AND 128),
  agreement_version TEXT NOT NULL CHECK (char_length(agreement_version) BETWEEN 1 AND 128),
  license_version TEXT NOT NULL CHECK (char_length(license_version) BETWEEN 1 AND 128),
  pricing_version TEXT NOT NULL CHECK (char_length(pricing_version) BETWEEN 1 AND 128),
  royalty_rule_version TEXT NOT NULL CHECK (char_length(royalty_rule_version) BETWEEN 1 AND 128),
  commission_rule_version TEXT NOT NULL CHECK (char_length(commission_rule_version) BETWEEN 1 AND 128),
  reporting_period TEXT NOT NULL CHECK (reporting_period IN ('DAILY','WEEKLY','MONTHLY','QUARTERLY','ANNUAL','CUSTOM')),
  basis_snapshot JSONB NOT NULL CHECK (jsonb_typeof(basis_snapshot)='object'),
  rate_snapshot JSONB NOT NULL CHECK (jsonb_typeof(rate_snapshot)='object'),
  participants_snapshot JSONB NOT NULL CHECK (jsonb_typeof(participants_snapshot)='array'),
  calculated_at TIMESTAMPTZ NOT NULL,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  payable_base_minor NUMERIC(38,0) NOT NULL CHECK (payable_base_minor >= 0),
  snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(snapshot_json)='object'),
  state TEXT NOT NULL DEFAULT 'RECORDED' CHECK (state='RECORDED'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_creator_revenue_allocations_source ON creator_revenue_allocations(source_type,source_id,created_at);
CREATE INDEX ix_creator_revenue_allocations_calculation ON creator_revenue_allocations(settlement_calculation_id);

CREATE TABLE creator_revenue_allocation_lines (
  allocation_line_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(allocation_line_id) BETWEEN 1 AND 160),
  allocation_id TEXT NOT NULL REFERENCES creator_revenue_allocations(allocation_id),
  line_type TEXT NOT NULL CHECK (line_type IN ('BENEFICIARY','RETAINED')),
  beneficiary_id TEXT,
  rule_id TEXT,
  basis TEXT,
  amount_minor NUMERIC(38,0) NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 512),
  source_reference TEXT NOT NULL CHECK (char_length(source_reference) BETWEEN 1 AND 512),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((line_type='BENEFICIARY' AND beneficiary_id IS NOT NULL AND (rule_id IS NOT NULL OR basis IS NOT NULL))
      OR (line_type='RETAINED' AND beneficiary_id IS NULL AND rule_id IS NULL))
);
CREATE INDEX ix_creator_revenue_allocation_lines_parent ON creator_revenue_allocation_lines(allocation_id,allocation_line_id);
CREATE INDEX ix_creator_revenue_allocation_lines_beneficiary ON creator_revenue_allocation_lines(beneficiary_id,created_at) WHERE beneficiary_id IS NOT NULL;

CREATE TABLE creator_revenue_allocation_events (
  event_id TEXT PRIMARY KEY NOT NULL CHECK (char_length(event_id) BETWEEN 1 AND 128),
  allocation_id TEXT NOT NULL UNIQUE REFERENCES creator_revenue_allocations(allocation_id),
  related_allocation_id TEXT REFERENCES creator_revenue_allocations(allocation_id),
  event_type TEXT NOT NULL CHECK (event_type IN ('REVOKED','REBUILT')),
  source_type TEXT NOT NULL CHECK (source_type IN ('ORDER','PAYMENT','USAGE','SALES','CAMPAIGN','DISTRIBUTION','ROYALTY_REPORT','REVENUE_SHARE_REPORT')),
  source_id TEXT NOT NULL CHECK (char_length(source_id) BETWEEN 1 AND 255),
  source_reference TEXT NOT NULL CHECK (char_length(source_reference) BETWEEN 1 AND 512),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 512),
  idempotency_key TEXT NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 160),
  request_hash TEXT NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}CREATE FUNCTION w07_d104_creator_revenue_conservation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $pay007$
DECLARE
  allocation_key TEXT;
  expected NUMERIC;
  actual NUMERIC;
  line_count BIGINT;
  mismatch_count BIGINT;
  source_ref TEXT;
BEGIN
  IF TG_TABLE_NAME='creator_revenue_allocations' THEN allocation_key := NEW.allocation_id;
  ELSE allocation_key := NEW.allocation_id;
  END IF;
  SELECT payable_base_minor,source_reference INTO expected, source_ref
    FROM public.creator_revenue_allocations WHERE allocation_id=allocation_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator revenue allocation header missing' USING ERRCODE='23514'; END IF;
  SELECT COALESCE(SUM(l.amount_minor),0),COUNT(*),
         COUNT(*) FILTER (WHERE l.currency<>(SELECT currency FROM public.creator_revenue_allocations WHERE allocation_id=allocation_key)
                           OR l.source_reference<>source_ref
                           OR (l.line_type='BENEFICIARY' AND NOT EXISTS (
                             SELECT 1 FROM public.creator_revenue_allocations a,
                               LATERAL jsonb_array_elements(a.participants_snapshot) participant
                              WHERE a.allocation_id=allocation_key
                                AND participant->>'partyRef'=l.beneficiary_id
                           )))
    INTO actual,line_count,mismatch_count
    FROM public.creator_revenue_allocation_lines l WHERE l.allocation_id=allocation_key;
  IF actual<>expected OR mismatch_count<>0 OR (expected>0 AND line_count=0) THEN
    RAISE EXCEPTION 'creator revenue allocation lines must conserve the payable base and match source/currency' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$pay007$;
CREATE CONSTRAINT TRIGGER creator_revenue_allocation_header_conservation
  AFTER INSERT ON creator_revenue_allocations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_conservation();
CREATE CONSTRAINT TRIGGER creator_revenue_allocation_line_conservation
  AFTER INSERT ON creator_revenue_allocation_lines DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_conservation();

CREATE FUNCTION w07_d104_creator_revenue_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $pay007$
BEGIN
  RAISE EXCEPTION 'creator revenue allocation facts are immutable and retained' USING ERRCODE='23514';
END;
$pay007$;
CREATE TRIGGER creator_revenue_allocations_immutable
  BEFORE UPDATE OR DELETE ON creator_revenue_allocations
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_immutable();
CREATE TRIGGER creator_revenue_allocation_lines_immutable
  BEFORE UPDATE OR DELETE ON creator_revenue_allocation_lines
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_immutable();
CREATE TRIGGER creator_revenue_allocation_events_immutable
  BEFORE UPDATE OR DELETE ON creator_revenue_allocation_events
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_immutable();

COMMENT ON TABLE creator_revenue_allocations IS
  'PAY-007 immutable snapshot of an allocation calculated from authoritative versioned agreement/license/pricing/rule facts; recording does not post ledger or settle.';
COMMENT ON TABLE creator_revenue_allocation_lines IS
  'PAY-007 immutable beneficiary and retained allocation lines; exact integer minor-unit amounts, linked to one snapshot.';
COMMENT ON TABLE creator_revenue_allocation_events IS
  'PAY-007 append-only source lifecycle events; REVOKED preserves the original snapshot and REBUILT links it to a replacement snapshot.';
),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((event_type='REVOKED' AND related_allocation_id IS NULL)
      OR (event_type='REBUILT' AND related_allocation_id IS NOT NULL AND related_allocation_id<>allocation_id))
);
CREATE INDEX ix_creator_revenue_allocation_events_source
  ON creator_revenue_allocation_events(source_type,source_id,created_at);
CREATE INDEX ix_creator_revenue_allocation_events_related
  ON creator_revenue_allocation_events(related_allocation_id,created_at)
  WHERE related_allocation_id IS NOT NULL;

CREATE FUNCTION w07_d104_creator_revenue_conservation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $pay007$
DECLARE
  allocation_key TEXT;
  expected NUMERIC;
  actual NUMERIC;
  line_count BIGINT;
  mismatch_count BIGINT;
  source_ref TEXT;
BEGIN
  IF TG_TABLE_NAME='creator_revenue_allocations' THEN allocation_key := NEW.allocation_id;
  ELSE allocation_key := NEW.allocation_id;
  END IF;
  SELECT payable_base_minor,source_reference INTO expected, source_ref
    FROM public.creator_revenue_allocations WHERE allocation_id=allocation_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'creator revenue allocation header missing' USING ERRCODE='23514'; END IF;
  SELECT COALESCE(SUM(l.amount_minor),0),COUNT(*),
         COUNT(*) FILTER (WHERE l.currency<>(SELECT currency FROM public.creator_revenue_allocations WHERE allocation_id=allocation_key)
                           OR l.source_reference<>source_ref
                           OR (l.line_type='BENEFICIARY' AND NOT EXISTS (
                             SELECT 1 FROM public.creator_revenue_allocations a,
                               LATERAL jsonb_array_elements(a.participants_snapshot) participant
                              WHERE a.allocation_id=allocation_key
                                AND participant->>'partyRef'=l.beneficiary_id
                           )))
    INTO actual,line_count,mismatch_count
    FROM public.creator_revenue_allocation_lines l WHERE l.allocation_id=allocation_key;
  IF actual<>expected OR mismatch_count<>0 OR (expected>0 AND line_count=0) THEN
    RAISE EXCEPTION 'creator revenue allocation lines must conserve the payable base and match source/currency' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$pay007$;
CREATE CONSTRAINT TRIGGER creator_revenue_allocation_header_conservation
  AFTER INSERT ON creator_revenue_allocations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_conservation();
CREATE CONSTRAINT TRIGGER creator_revenue_allocation_line_conservation
  AFTER INSERT ON creator_revenue_allocation_lines DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_conservation();

CREATE FUNCTION w07_d104_creator_revenue_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public AS $pay007$
BEGIN
  RAISE EXCEPTION 'creator revenue allocation facts are immutable and retained' USING ERRCODE='23514';
END;
$pay007$;
CREATE TRIGGER creator_revenue_allocations_immutable
  BEFORE UPDATE OR DELETE ON creator_revenue_allocations
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_immutable();
CREATE TRIGGER creator_revenue_allocation_lines_immutable
  BEFORE UPDATE OR DELETE ON creator_revenue_allocation_lines
  FOR EACH ROW EXECUTE FUNCTION w07_d104_creator_revenue_immutable();

COMMENT ON TABLE creator_revenue_allocations IS
  'PAY-007 immutable snapshot of an allocation calculated from authoritative versioned agreement/license/pricing/rule facts; recording does not post ledger or settle.';
COMMENT ON TABLE creator_revenue_allocation_lines IS
  'PAY-007 immutable beneficiary and retained allocation lines; exact integer minor-unit amounts, linked to one snapshot.';
