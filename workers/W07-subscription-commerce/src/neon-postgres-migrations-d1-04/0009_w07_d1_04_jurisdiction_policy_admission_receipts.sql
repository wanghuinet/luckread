-- W07 immutable jurisdiction policy admission evidence.
CREATE TABLE jurisdiction_policy_admission_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL,
  policy_id TEXT NOT NULL,
  market_code TEXT NOT NULL,
  product_type TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  policy_version BIGINT NOT NULL CHECK (policy_version>=1),
  policy_hash TEXT NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}$'),
  policy_decision_id TEXT NOT NULL CHECK (policy_decision_id ~ '^jprd_[A-Za-z0-9_-]{12,100}
  tax_provider_id TEXT NOT NULL,
  tax_provider_reference TEXT NOT NULL,
  tax_capability_decision_id TEXT NOT NULL CHECK (tax_capability_decision_id ~ '^pcrd_[A-Za-z0-9_-]{12,100}
  psp_provider_id TEXT NOT NULL,
  psp_provider_reference TEXT NOT NULL,
  psp_capability_decision_id TEXT NOT NULL CHECK (psp_capability_decision_id ~ '^pcrd_[A-Za-z0-9_-]{12,100}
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
  provider_source_count INTEGER;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF jsonb_typeof(policy_row.source_references)<>'array' THEN
      RAISE EXCEPTION 'policy source references must be a JSON array' USING ERRCODE='23514';
    END IF;
    SELECT count(*) INTO provider_source_count
    FROM jsonb_array_elements(policy_row.source_references) AS source
    WHERE source->>'sourceType'='PROVIDER_CAPABILITY';
    IF provider_source_count<>2 THEN
      RAISE EXCEPTION 'exactly two provider capability source references are required' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
),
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
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $
DECLARE
  policy_row RECORD;
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT p.* INTO policy_row
    FROM public.jurisdiction_policy_versions p
    WHERE p.policy_id=NEW.policy_id
      AND p.market_code=NEW.market_code
      AND p.product_type=NEW.product_type
      AND p.transaction_type=NEW.transaction_type
      AND p.policy_version=NEW.policy_version
      AND p.policy_hash=NEW.policy_hash
      AND p.status='DRAFT'
      AND p.tax_calculation_provider_ref=NEW.tax_provider_reference
      AND p.psp_route_policy_ref=NEW.psp_provider_reference;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'admission receipt must bind an exact immutable DRAFT policy tuple' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='TAX_CALCULATION'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.tax_provider_id
        AND source->>'providerReference'=NEW.tax_provider_reference
        AND source->>'evidenceRef'=NEW.tax_capability_decision_id
    ) OR NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(policy_row.source_references) AS source
      WHERE source->>'sourceType'='PROVIDER_CAPABILITY'
        AND source->>'capabilityType'='PAYMENT_PROCESSING'
        AND source->>'jurisdiction'=NEW.market_code
        AND source->>'providerId'=NEW.psp_provider_id
        AND source->>'providerReference'=NEW.psp_provider_reference
        AND source->>'evidenceRef'=NEW.psp_capability_decision_id
    ) THEN
      RAISE EXCEPTION 'admission receipt provider decisions must match exact policy source references' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'jurisdiction policy admission receipts are append-only' USING ERRCODE='23514';
END;
$;
CREATE TRIGGER jurisdiction_policy_admission_receipt_append_only
BEFORE INSERT OR UPDATE OR DELETE ON jurisdiction_policy_admission_receipts
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_admission_receipt_immutable();

-- Replace the existing write guard in a forward-only migration. Historical 0007 remains unchanged.
CREATE OR REPLACE FUNCTION w07_d104_merchant_seller_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'merchant_primary_store_guard' THEN
      IF NEW.primary_store_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.primary_store_id AND s.merchant_id=NEW.merchant_id
      ) THEN
        RAISE EXCEPTION 'primary store must belong to the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_identity_immutable' THEN
      IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.merchant_type IS DISTINCT FROM OLD.merchant_type
        OR NEW.identity_ref IS DISTINCT FROM OLD.identity_ref
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'merchant update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'merchant_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING' AND NEW.status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','RESTRICTED','SUSPENDED','CLOSED'))
        OR (OLD.status='RESTRICTED' AND NEW.status IN ('RESTRICTED','ACTIVE','SUSPENDED','CLOSED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','RESTRICTED','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')
      ) THEN RAISE EXCEPTION 'forbidden merchant status transition' USING ERRCODE='23514'; END IF;
    WHEN 'merchant_retained' THEN
      RAISE EXCEPTION 'merchant records are retained' USING ERRCODE='23514';

    WHEN 'store_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'store requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'store_identity_immutable' THEN
      IF NEW.store_id IS DISTINCT FROM OLD.store_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'store identity and ownership are immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'store_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'store update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'store_transition_guard' THEN
      IF NOT ((OLD.status='OPEN' AND NEW.status IN ('OPEN','PAUSED','CLOSED'))
        OR (OLD.status='PAUSED' AND NEW.status IN ('PAUSED','OPEN','CLOSED'))
        OR (OLD.status='CLOSED' AND NEW.status='CLOSED')) THEN
        RAISE EXCEPTION 'forbidden store status transition' USING ERRCODE='23514';
      END IF;
    WHEN 'store_retained' THEN
      RAISE EXCEPTION 'store records are retained' USING ERRCODE='23514';

    WHEN 'qualification_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'qualification requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_identity_immutable' THEN
      IF NEW.qualification_id IS DISTINCT FROM OLD.qualification_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.jurisdiction_country IS DISTINCT FROM OLD.jurisdiction_country
        OR NEW.jurisdiction_region IS DISTINCT FROM OLD.jurisdiction_region
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'qualification identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'qualification update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'qualification_transition_guard' THEN
      IF NOT (
        (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','APPROVED','DENIED','RE_REVIEW'))
        OR (OLD.status='APPROVED' AND NEW.status IN ('APPROVED','EXPIRED','RE_REVIEW'))
        OR (OLD.status='DENIED' AND NEW.status IN ('DENIED','RE_REVIEW'))
        OR (OLD.status='EXPIRED' AND NEW.status IN ('EXPIRED','RE_REVIEW'))
        OR (OLD.status='RE_REVIEW' AND NEW.status IN ('RE_REVIEW','APPROVED','DENIED'))
      ) THEN RAISE EXCEPTION 'forbidden qualification status transition' USING ERRCODE='23514'; END IF;
    WHEN 'qualification_retained' THEN
      RAISE EXCEPTION 'qualification records are retained' USING ERRCODE='23514';

    WHEN 'staff_requires_merchant' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status<>'CLOSED') THEN
        RAISE EXCEPTION 'staff membership requires an existing non-closed merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_identity_immutable' THEN
      IF NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'staff identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'staff update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'staff_transition_guard' THEN
      IF NOT (
        (OLD.status='INVITED' AND NEW.status IN ('INVITED','ACTIVE','REMOVED'))
        OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REMOVED'))
        OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REMOVED'))
        OR (OLD.status='REMOVED' AND NEW.status='REMOVED')
      ) THEN RAISE EXCEPTION 'forbidden staff status transition' USING ERRCODE='23514'; END IF;
    WHEN 'staff_retained' THEN
      RAISE EXCEPTION 'merchant staff records are retained' USING ERRCODE='23514';

    WHEN 'scope_requires_active_staff' THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_staff s
        WHERE s.staff_id=NEW.staff_id AND s.merchant_id=NEW.merchant_id AND s.status='ACTIVE') THEN
        RAISE EXCEPTION 'scope requires active staff in the same merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.scope_type='STORE' AND NOT EXISTS (
        SELECT 1 FROM public.merchant_stores s
        WHERE s.store_id=NEW.resource_id AND s.merchant_id=NEW.merchant_id AND s.status<>'CLOSED'
      ) THEN
        RAISE EXCEPTION 'store scope requires a store owned by the same merchant' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_identity_immutable' THEN
      IF NEW.scope_id IS DISTINCT FROM OLD.scope_id
        OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
        OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
        OR NEW.scope_type IS DISTINCT FROM OLD.scope_type
        OR NEW.resource_id IS DISTINCT FROM OLD.resource_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'merchant scope identity is immutable' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_version_guard' THEN
      IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'scope update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_transition_guard' THEN
      IF NOT ((OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','REVOKED'))
        OR (OLD.status='REVOKED' AND NEW.status='REVOKED')) THEN
        RAISE EXCEPTION 'revoked merchant scope is terminal' USING ERRCODE='23514';
      END IF;
    WHEN 'scope_retained' THEN
      RAISE EXCEPTION 'merchant scope grants are retained' USING ERRCODE='23514';

    WHEN 'association_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'creator/merchant association must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.association_id IS DISTINCT FROM OLD.association_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.creator_identity_authority IS DISTINCT FROM OLD.creator_identity_authority
          OR NEW.creator_identity_ref IS DISTINCT FROM OLD.creator_identity_ref
          OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'creator/merchant association identity is immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'association update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.status='PENDING_REVIEW' AND NEW.status IN ('PENDING_REVIEW','ACTIVE','REVOKED'))
          OR (OLD.status='ACTIVE' AND NEW.status IN ('ACTIVE','SUSPENDED','REVOKED'))
          OR (OLD.status='SUSPENDED' AND NEW.status IN ('SUSPENDED','ACTIVE','REVOKED'))
          OR (OLD.status='REVOKED' AND NEW.status='REVOKED')
        ) THEN
          RAISE EXCEPTION 'forbidden creator/merchant association transition' USING ERRCODE='23514';
        END IF;
      END IF;
      IF NEW.status<>'REVOKED' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')) THEN
        RAISE EXCEPTION 'non-revoked creator association requires a non-restricted, non-closed merchant' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
        RAISE EXCEPTION 'creator association cannot become active before merchant approval' USING ERRCODE='23514';
      END IF;
      IF NEW.status='ACTIVE' AND (
        NEW.review_decision_ref IS NULL OR NEW.reviewed_by_user_id IS NULL
        OR NEW.effective_at IS NULL OR NEW.effective_at>now()
        OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now())
      ) THEN
        RAISE EXCEPTION 'active creator association requires effective W06 review evidence and a current validity interval' USING ERRCODE='23514';
      END IF;

    WHEN 'association_retained' THEN
      RAISE EXCEPTION 'creator/merchant association records are retained' USING ERRCODE='23514';

    WHEN 'market_admission_write_guard' THEN
      IF TG_OP='INSERT' THEN
        IF NEW.version<>1 THEN
          RAISE EXCEPTION 'market admission must start at version one' USING ERRCODE='23514';
        END IF;
      ELSE
        IF NEW.admission_id IS DISTINCT FROM OLD.admission_id
          OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
          OR NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
          OR NEW.market_code IS DISTINCT FROM OLD.market_code
          OR NEW.association_version IS DISTINCT FROM OLD.association_version
          OR NEW.declaration_version IS DISTINCT FROM OLD.declaration_version
          OR NEW.seller_establishment_country IS DISTINCT FROM OLD.seller_establishment_country
          OR NEW.seller_legal_form IS DISTINCT FROM OLD.seller_legal_form
          OR NEW.seller_tax_residence_country IS DISTINCT FROM OLD.seller_tax_residence_country
          OR NEW.declared_by_user_id IS DISTINCT FROM OLD.declared_by_user_id
          OR NEW.declaration_submitted_at IS DISTINCT FROM OLD.declaration_submitted_at
          OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
          RAISE EXCEPTION 'market admission identity and submitted declaration versions are immutable' USING ERRCODE='23514';
        END IF;
        IF NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
          RAISE EXCEPTION 'market admission update requires one-step version CAS and increasing updated_at' USING ERRCODE='23514';
        END IF;
        IF NOT (
          (OLD.state='SELECTED' AND NEW.state IN ('SELECTED','REVIEW_REQUIRED','UNSUPPORTED'))
          OR (OLD.state='REVIEW_REQUIRED' AND NEW.state IN ('REVIEW_REQUIRED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='ACTIVE' AND NEW.state IN ('ACTIVE','SUSPENDED','UNSUPPORTED'))
          OR (OLD.state='SUSPENDED' AND NEW.state IN ('SUSPENDED','ACTIVE','UNSUPPORTED'))
          OR (OLD.state='UNSUPPORTED' AND NEW.state='UNSUPPORTED')
        ) THEN
          RAISE EXCEPTION 'forbidden market admission transition' USING ERRCODE='23514';
        END IF;
      END IF;
      -- Every admission row, including SELECTED, must be anchored to the
      -- exact non-revoked creator/merchant association and a retained merchant.
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id) THEN
        RAISE EXCEPTION 'market admission requires an existing merchant' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version>=NEW.association_version) THEN
        RAISE EXCEPTION 'market admission requires its existing creator/merchant association version' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.merchant_profiles m
        WHERE m.merchant_id=NEW.merchant_id AND m.status IN ('PENDING','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while merchant is restricted or suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE') AND NOT EXISTS (
        SELECT 1 FROM public.creator_merchant_associations a
        WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
          AND a.version=NEW.association_version AND a.status IN ('PENDING_REVIEW','ACTIVE')
      ) THEN
        RAISE EXCEPTION 'market admission cannot progress while creator/merchant association is suspended' USING ERRCODE='23514';
      END IF;
      IF NEW.state='ACTIVE' THEN
        IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles m
          WHERE m.merchant_id=NEW.merchant_id AND m.status='ACTIVE') THEN
          RAISE EXCEPTION 'active market admission requires an active merchant' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.creator_merchant_associations a
          WHERE a.creator_id=NEW.creator_id AND a.merchant_id=NEW.merchant_id
            AND a.status='ACTIVE' AND a.version=NEW.association_version) THEN
          RAISE EXCEPTION 'active market admission requires the exact active creator/merchant association version' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.merchant_qualifications q
          WHERE q.qualification_id=NEW.seller_qualification_ref
            AND q.merchant_id=NEW.merchant_id AND q.capability='SUBSCRIPTION'
            AND q.jurisdiction_country=split_part(NEW.market_code,'-',1)
            AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(NEW.market_code,'-',2),'')
            AND q.status='APPROVED'
            AND (q.expires_at IS NULL OR q.expires_at>now())) THEN
          RAISE EXCEPTION 'active market admission requires an approved subscription seller qualification for its market' USING ERRCODE='23514';
        END IF;
        IF NEW.effective_at IS NULL OR NEW.effective_at>now()
          OR (NEW.expires_at IS NOT NULL AND NEW.expires_at<=now()) THEN
          RAISE EXCEPTION 'active market admission requires a current effective interval' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.jurisdiction_policy_versions p
          WHERE p.policy_id=NEW.legal_policy_ref AND p.market_code=NEW.market_code
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND (p.status='APPROVED' OR EXISTS (
              SELECT 1 FROM public.jurisdiction_policy_admission_receipts r
              WHERE r.policy_id=p.policy_id AND r.market_code=p.market_code
                AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
                AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
                AND r.tax_calculation_provider_ref=p.tax_calculation_provider_ref
                AND r.psp_route_policy_ref=p.psp_route_policy_ref
            ))
            AND p.product_seller_role='CREATOR'
            AND p.tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR')
            AND p.policy_version::text=NEW.tax_policy_version
            AND p.psp_route_policy_ref=NEW.psp_route_ref
            AND p.effective_from<=now() AND (p.effective_until IS NULL OR p.effective_until>now())) THEN
          RAISE EXCEPTION 'active market admission requires the currently effective approved seller, jurisdiction, tax and PSP policy version' USING ERRCODE='23514';
        END IF;
      END IF;

    WHEN 'market_admission_retained' THEN
      RAISE EXCEPTION 'market admission records are retained; publish a new version' USING ERRCODE='23514';
    ELSE
      RAISE EXCEPTION 'unknown W07 merchant/seller guard action %',TG_ARGV[0] USING ERRCODE='55000';
  END CASE;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
