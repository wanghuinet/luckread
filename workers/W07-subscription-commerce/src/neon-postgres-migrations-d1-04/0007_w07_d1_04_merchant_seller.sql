-- NEON_D1_04_W07_MERCHANT_SELLER_SCHEMA_V1
-- Target: luckread_finance (D1-04), PostgreSQL 18; logical owner W07.
-- Contract source: docs/116-MERCHANT-SELLER-PLATFORM-CONTRACT-v1.0.md and
-- docs/118-MERCHANT-SELLER-DATA-CONTRACT-v1.0.md.
-- Additive only. No cross-domain foreign keys, user/identity copies, ledger, tax,
-- payment routing, seller-of-record resolver, business data or runtime bindings.
-- Schema-only candidate. Remote Neon apply and production cutover are not authorized.

CREATE TABLE merchant_profiles (
  merchant_id TEXT PRIMARY KEY NOT NULL
    CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  merchant_type TEXT NOT NULL
    CHECK (merchant_type IN ('INDIVIDUAL','BUSINESS','BRAND','ORGANIZATION','SERVICE_PROVIDER')),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','ACTIVE','RESTRICTED','SUSPENDED','CLOSED')),
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 160),
  identity_ref TEXT NOT NULL CHECK (char_length(identity_ref) BETWEEN 1 AND 512),
  verification_ref TEXT CHECK (verification_ref IS NULL OR char_length(verification_ref) BETWEEN 1 AND 512),
  primary_store_id TEXT
    CHECK (primary_store_id IS NULL OR (char_length(primary_store_id)=30 AND primary_store_id ~ '^str_[A-Za-z0-9]{26}$')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at)
);

CREATE TABLE merchant_stores (
  store_id TEXT PRIMARY KEY NOT NULL
    CHECK (char_length(store_id)=30 AND store_id ~ '^str_[A-Za-z0-9]{26}$'),
  merchant_id TEXT NOT NULL
    CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PAUSED','CLOSED')),
  profile_ref TEXT CHECK (profile_ref IS NULL OR char_length(profile_ref) BETWEEN 1 AND 512),
  locale TEXT CHECK (locale IS NULL OR locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  region TEXT CHECK (region IS NULL OR char_length(region) BETWEEN 1 AND 64),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at)
);

CREATE TABLE merchant_qualifications (
  qualification_id TEXT PRIMARY KEY NOT NULL
    CHECK (char_length(qualification_id)=30 AND qualification_id ~ '^mql_[A-Za-z0-9]{26}$'),
  merchant_id TEXT NOT NULL
    CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  capability TEXT NOT NULL
    CHECK (capability IN ('DIGITAL_GOODS','PHYSICAL_GOODS','SUBSCRIPTION','CREATOR_AFFILIATE','LIVE_COMMERCE')),
  jurisdiction_country CHAR(2) NOT NULL CHECK (jurisdiction_country ~ '^[A-Z]{2}$'),
  jurisdiction_region TEXT CHECK (jurisdiction_region IS NULL OR char_length(jurisdiction_region) BETWEEN 1 AND 64),
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('PENDING_REVIEW','APPROVED','DENIED','EXPIRED','RE_REVIEW')),
  evidence_ref TEXT CHECK (evidence_ref IS NULL OR char_length(evidence_ref) BETWEEN 1 AND 512),
  expires_at TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at),
  CHECK (expires_at IS NULL OR expires_at>created_at)
);

CREATE TABLE merchant_staff (
  staff_id TEXT PRIMARY KEY NOT NULL
    CHECK (char_length(staff_id)=30 AND staff_id ~ '^mst_[A-Za-z0-9]{26}$'),
  merchant_id TEXT NOT NULL
    CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  user_id TEXT NOT NULL CHECK (char_length(user_id) BETWEEN 1 AND 256),
  role TEXT NOT NULL
    CHECK (role IN ('OWNER','ADMIN','OPERATOR','FINANCE','CUSTOMER_SERVICE','ANALYST')),
  status TEXT NOT NULL DEFAULT 'INVITED'
    CHECK (status IN ('INVITED','ACTIVE','SUSPENDED','REMOVED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at)
);

CREATE TABLE merchant_scopes (
  scope_id TEXT PRIMARY KEY NOT NULL
    CHECK (char_length(scope_id)=30 AND scope_id ~ '^msc_[A-Za-z0-9]{26}$'),
  merchant_id TEXT NOT NULL
    CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  staff_id TEXT NOT NULL
    CHECK (char_length(staff_id)=30 AND staff_id ~ '^mst_[A-Za-z0-9]{26}$'),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('STORE','PRODUCT','ORDER','SETTLEMENT_VIEW')),
  resource_id TEXT NOT NULL CHECK (char_length(resource_id) BETWEEN 1 AND 256),
  access_level TEXT NOT NULL CHECK (access_level IN ('READ','WRITE','MANAGE')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at),
  CHECK (scope_type<>'SETTLEMENT_VIEW' OR access_level='READ')
);

CREATE INDEX ix_merchant_profiles_status_created
  ON merchant_profiles(status,created_at,merchant_id);
CREATE INDEX ix_merchant_stores_merchant_status_created
  ON merchant_stores(merchant_id,status,created_at,store_id);
CREATE UNIQUE INDEX ux_merchant_qualifications_jurisdiction
  ON merchant_qualifications(merchant_id,capability,jurisdiction_country,COALESCE(jurisdiction_region,''));
CREATE INDEX ix_merchant_qualifications_status_expiry
  ON merchant_qualifications(status,expires_at,merchant_id);
CREATE UNIQUE INDEX ux_merchant_staff_active_user
  ON merchant_staff(merchant_id,user_id) WHERE status='ACTIVE';
CREATE UNIQUE INDEX ux_merchant_staff_active_owner
  ON merchant_staff(merchant_id) WHERE role='OWNER' AND status='ACTIVE';
CREATE UNIQUE INDEX ux_merchant_scopes_active_resource
  ON merchant_scopes(merchant_id,staff_id,scope_type,resource_id) WHERE status='ACTIVE';
CREATE INDEX ix_merchant_scopes_staff_status
  ON merchant_scopes(staff_id,status,scope_type,resource_id);

CREATE FUNCTION w07_d104_merchant_seller_guard()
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
            AND p.product_type IN ('MEMBERSHIP','SUBSCRIPTION') AND p.status='APPROVED'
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

CREATE TRIGGER merchant_primary_store_guard
BEFORE INSERT OR UPDATE OF primary_store_id ON merchant_profiles
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('merchant_primary_store_guard');
CREATE TRIGGER merchant_identity_immutable
BEFORE UPDATE ON merchant_profiles
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('merchant_identity_immutable');
CREATE TRIGGER merchant_version_guard
BEFORE UPDATE ON merchant_profiles
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('merchant_version_guard');
CREATE TRIGGER merchant_transition_guard
BEFORE UPDATE OF status ON merchant_profiles
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('merchant_transition_guard');
CREATE TRIGGER merchant_retained
BEFORE DELETE ON merchant_profiles
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('merchant_retained');

CREATE TRIGGER store_requires_merchant
BEFORE INSERT ON merchant_stores
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('store_requires_merchant');
CREATE TRIGGER store_identity_immutable
BEFORE UPDATE ON merchant_stores
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('store_identity_immutable');
CREATE TRIGGER store_version_guard
BEFORE UPDATE ON merchant_stores
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('store_version_guard');
CREATE TRIGGER store_transition_guard
BEFORE UPDATE OF status ON merchant_stores
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('store_transition_guard');
CREATE TRIGGER store_retained
BEFORE DELETE ON merchant_stores
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('store_retained');

CREATE TRIGGER qualification_requires_merchant
BEFORE INSERT ON merchant_qualifications
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('qualification_requires_merchant');
CREATE TRIGGER qualification_identity_immutable
BEFORE UPDATE ON merchant_qualifications
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('qualification_identity_immutable');
CREATE TRIGGER qualification_version_guard
BEFORE UPDATE ON merchant_qualifications
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('qualification_version_guard');
CREATE TRIGGER qualification_transition_guard
BEFORE UPDATE OF status ON merchant_qualifications
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('qualification_transition_guard');
CREATE TRIGGER qualification_retained
BEFORE DELETE ON merchant_qualifications
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('qualification_retained');

CREATE TRIGGER staff_requires_merchant
BEFORE INSERT ON merchant_staff
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('staff_requires_merchant');
CREATE TRIGGER staff_identity_immutable
BEFORE UPDATE ON merchant_staff
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('staff_identity_immutable');
CREATE TRIGGER staff_version_guard
BEFORE UPDATE ON merchant_staff
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('staff_version_guard');
CREATE TRIGGER staff_transition_guard
BEFORE UPDATE OF status ON merchant_staff
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('staff_transition_guard');
CREATE TRIGGER staff_retained
BEFORE DELETE ON merchant_staff
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('staff_retained');

CREATE TRIGGER scope_requires_active_staff
BEFORE INSERT ON merchant_scopes
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('scope_requires_active_staff');
CREATE TRIGGER scope_identity_immutable
BEFORE UPDATE ON merchant_scopes
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('scope_identity_immutable');
CREATE TRIGGER scope_version_guard
BEFORE UPDATE ON merchant_scopes
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('scope_version_guard');
CREATE TRIGGER scope_transition_guard
BEFORE UPDATE OF status ON merchant_scopes
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('scope_transition_guard');
CREATE TRIGGER scope_retained
BEFORE DELETE ON merchant_scopes
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('scope_retained');

COMMENT ON TABLE merchant_profiles IS 'W07 authoritative merchant identity/lifecycle record; legal identity is referenced, never copied.';
COMMENT ON TABLE merchant_stores IS 'W07 merchant-owned store records; ownership is immutable and enforced without cross-domain foreign keys.';
COMMENT ON TABLE merchant_qualifications IS 'W07 seller capability qualification by jurisdiction; evidence is stored by reference only.';
COMMENT ON TABLE merchant_staff IS 'W07 merchant staff membership; user identity remains owned by W02.';
COMMENT ON TABLE merchant_scopes IS 'W07 explicit deny-by-default staff resource scopes; settlement scope is read-only.';

-- Creator identity is resolved by W08; W02 user identity remains an opaque
-- authenticated actor reference. W06 supplies the independent review decision.
CREATE TABLE creator_merchant_associations (
  association_id TEXT PRIMARY KEY NOT NULL,
  creator_id TEXT NOT NULL CHECK (char_length(creator_id) BETWEEN 1 AND 128),
  merchant_id TEXT NOT NULL CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  creator_identity_authority TEXT NOT NULL DEFAULT 'W08' CHECK (creator_identity_authority='W08'),
  creator_identity_ref TEXT NOT NULL CHECK (char_length(creator_identity_ref) BETWEEN 1 AND 512),
  requested_by_user_id TEXT NOT NULL CHECK (char_length(requested_by_user_id) BETWEEN 1 AND 128),
  status TEXT NOT NULL CHECK (status IN ('PENDING_REVIEW','ACTIVE','SUSPENDED','REVOKED')),
  review_decision_ref TEXT CHECK (review_decision_ref IS NULL OR char_length(review_decision_ref) BETWEEN 1 AND 512),
  reviewed_by_user_id TEXT CHECK (reviewed_by_user_id IS NULL OR char_length(reviewed_by_user_id) BETWEEN 1 AND 128),
  effective_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at),
  CHECK (expires_at IS NULL OR effective_at IS NULL OR expires_at>effective_at),
  CHECK (status<>'ACTIVE' OR (review_decision_ref IS NOT NULL AND reviewed_by_user_id IS NOT NULL AND effective_at IS NOT NULL))
);
CREATE INDEX ix_creator_merchant_associations_creator_state
  ON creator_merchant_associations (creator_id,status,updated_at DESC);

CREATE TABLE merchant_market_admissions (
  admission_id TEXT PRIMARY KEY NOT NULL,
  creator_id TEXT NOT NULL CHECK (char_length(creator_id) BETWEEN 1 AND 128),
  merchant_id TEXT NOT NULL CHECK (char_length(merchant_id)=30 AND merchant_id ~ '^mrc_[A-Za-z0-9]{26}$'),
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  state TEXT NOT NULL CHECK (state IN ('SELECTED','REVIEW_REQUIRED','ACTIVE','SUSPENDED','UNSUPPORTED')),
  association_version BIGINT NOT NULL CHECK (association_version>=1),
  declaration_version BIGINT NOT NULL CHECK (declaration_version>=1),
  seller_establishment_country CHAR(2) NOT NULL CHECK (seller_establishment_country ~ '^[A-Z]{2}$'),
  seller_legal_form TEXT NOT NULL CHECK (seller_legal_form IN ('INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','LLC','PARTNERSHIP','NONPROFIT','OTHER')),
  seller_tax_residence_country CHAR(2) NOT NULL CHECK (seller_tax_residence_country ~ '^[A-Z]{2}$'),
  declared_by_user_id TEXT NOT NULL CHECK (char_length(declared_by_user_id) BETWEEN 1 AND 128),
  declaration_submitted_at TIMESTAMPTZ NOT NULL,
  seller_qualification_ref TEXT,
  legal_policy_ref TEXT,
  tax_policy_version TEXT,
  tax_decision_ref TEXT,
  psp_route_ref TEXT,
  review_decision_ref TEXT,
  reason_code TEXT,
  effective_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version>=1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at>=created_at),
  CHECK (expires_at IS NULL OR effective_at IS NULL OR expires_at>effective_at),
  CHECK (state<>'ACTIVE' OR (
    seller_qualification_ref IS NOT NULL AND legal_policy_ref IS NOT NULL
    AND tax_policy_version IS NOT NULL AND tax_decision_ref IS NOT NULL
    AND psp_route_ref IS NOT NULL AND review_decision_ref IS NOT NULL
    AND effective_at IS NOT NULL
  ))
);
CREATE UNIQUE INDEX ux_merchant_market_admissions_creator_market_version
  ON merchant_market_admissions (creator_id,market_code,declaration_version);
CREATE INDEX ix_merchant_market_admissions_market_state
  ON merchant_market_admissions (market_code,state,expires_at);

CREATE TABLE jurisdiction_policy_versions (
  policy_id TEXT PRIMARY KEY NOT NULL,
  market_code TEXT NOT NULL CHECK (market_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  product_type TEXT NOT NULL CHECK (product_type IN ('PAID_ARTICLE','PAID_VIDEO','MEMBERSHIP','SUBSCRIPTION')),
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('INITIAL','RENEWAL','UPGRADE','DOWNGRADE','REFUND','DISPUTE')),
  policy_version BIGINT NOT NULL CHECK (policy_version>=1),
  policy_hash TEXT NOT NULL CHECK (policy_hash ~ '^[a-f0-9]{64}
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','REVIEW_REQUIRED','APPROVED','RETIRED')),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','REVIEW_REQUIRED','APPROVED','RETIRED')),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','REVIEW_REQUIRED','APPROVED','RETIRED')),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

),
  status TEXT NOT NULL CHECK (status IN ('DRAFT','REVIEW_REQUIRED','APPROVED','RETIRED')),
  product_seller_role TEXT NOT NULL DEFAULT 'CREATOR' CHECK (product_seller_role='CREATOR'),
  tax_collection_role TEXT NOT NULL
    CHECK (tax_collection_role IN ('CREATOR_COLLECTS','PLATFORM_DEEMED_SUPPLIER','MARKETPLACE_FACILITATOR','REQUIRES_REVIEW')),
  tax_classification_ref TEXT NOT NULL,
  tax_calculation_provider_ref TEXT,
  psp_route_policy_ref TEXT,
  consumer_policy_ref TEXT,
  source_references JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_references)='array'),
  approval_ref TEXT,
  approved_by_user_id TEXT,
  effective_from TIMESTAMPTZ NOT NULL,
  effective_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK (status<>'APPROVED' OR (
    approval_ref IS NOT NULL AND approved_by_user_id IS NOT NULL
    AND tax_calculation_provider_ref IS NOT NULL AND psp_route_policy_ref IS NOT NULL
  )),
  CONSTRAINT uq_jurisdiction_policy_version UNIQUE (market_code,product_type,transaction_type,policy_version)
);
CREATE INDEX ix_jurisdiction_policy_market_effective
  ON jurisdiction_policy_versions (market_code,product_type,transaction_type,effective_from DESC);

CREATE FUNCTION w07_d104_jurisdiction_policy_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'jurisdiction policy versions are immutable; publish a new version'
    USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER jurisdiction_policy_no_update
BEFORE UPDATE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();
CREATE TRIGGER jurisdiction_policy_no_delete
BEFORE DELETE ON jurisdiction_policy_versions
FOR EACH ROW EXECUTE FUNCTION w07_d104_jurisdiction_policy_immutable();

CREATE TRIGGER creator_merchant_association_write_guard
BEFORE INSERT OR UPDATE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_write_guard');
CREATE TRIGGER creator_merchant_association_retained
BEFORE DELETE ON creator_merchant_associations
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('association_retained');
CREATE TRIGGER merchant_market_admission_write_guard
BEFORE INSERT OR UPDATE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_write_guard');
CREATE TRIGGER merchant_market_admission_retained
BEFORE DELETE ON merchant_market_admissions
FOR EACH ROW EXECUTE FUNCTION w07_d104_merchant_seller_guard('market_admission_retained');

COMMENT ON TABLE creator_merchant_associations IS 'Reviewed W08 creator identity to W07 merchant association; no cross-domain identity copy or client authority.';
COMMENT ON TABLE merchant_market_admissions IS 'Versioned creator/merchant destination-market admission; only ACTIVE with complete seller, legal, tax and PSP references is eligible for checkout.';
COMMENT ON TABLE jurisdiction_policy_versions IS 'Append-only, approved jurisdiction policy versions used to resolve transaction-time seller, tax and PSP decisions.';

