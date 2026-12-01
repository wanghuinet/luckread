-- NEON_D1_04_W07_BUYER_JURISDICTION_EVIDENCE_SCHEMA_V1
-- Target: luckread_finance (W07-owned Neon finance domain).
-- Additive schema only. No plaintext address, raw document, DOB, provider payload,
-- identity copy, tax calculation, market opening, or production enablement.
-- Address ciphertext must be produced by an application-layer authenticated-encryption
-- adapter using a managed key; key version is mandatory and plaintext fallback is forbidden.

CREATE TABLE buyer_billing_addresses (
  address_id TEXT PRIMARY KEY NOT NULL
    CHECK (address_id ~ '^baddr_[A-Za-z0-9-]{1,120}$'),
  buyer_user_id TEXT NOT NULL CHECK (char_length(buyer_user_id) BETWEEN 1 AND 256),
  address_version BIGINT NOT NULL CHECK (address_version >= 1),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  encrypted_address BYTEA NOT NULL CHECK (octet_length(encrypted_address) BETWEEN 29 AND 16384),
  encryption_key_version TEXT NOT NULL
    CHECK (char_length(encryption_key_version) BETWEEN 1 AND 128),
  declaration_status TEXT NOT NULL DEFAULT 'DECLARED_UNVERIFIED'
    CHECK (declaration_status IN ('DECLARED_UNVERIFIED','SUPERSEDED','DELETED')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (buyer_user_id, address_version),
  UNIQUE (buyer_user_id, address_id)
);

CREATE INDEX ix_buyer_billing_addresses_owner_current
  ON buyer_billing_addresses(buyer_user_id, updated_at DESC, address_version DESC)
  WHERE declaration_status = 'DECLARED_UNVERIFIED';

CREATE TABLE buyer_jurisdiction_evidence (
  evidence_id TEXT PRIMARY KEY NOT NULL
    CHECK (evidence_id ~ '^bevd_[A-Za-z0-9-]{1,120}$'),
  buyer_user_id TEXT NOT NULL CHECK (char_length(buyer_user_id) BETWEEN 1 AND 256),
  address_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('SUMSUB')),
  provider_applicant_ref TEXT NOT NULL CHECK (char_length(provider_applicant_ref) BETWEEN 1 AND 255),
  provider_check_ref TEXT NOT NULL CHECK (char_length(provider_check_ref) BETWEEN 1 AND 255),
  provider_event_ref TEXT NOT NULL CHECK (char_length(provider_event_ref) BETWEEN 1 AND 255),
  provider_event_created_at TIMESTAMPTZ NOT NULL,
  evidence_method TEXT NOT NULL
    CHECK (evidence_method IN ('DOCUMENT_POA','NON_DOCUMENT_RESIDENCY')),
  evidence_status TEXT NOT NULL
    CHECK (evidence_status IN ('VERIFICATION_PENDING','VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT','REJECTED','EXPIRED','REVOKED','MANUAL_REVIEW')),
  verified_country_code CHAR(2)
    CHECK (verified_country_code IS NULL OR verified_country_code ~ '^[A-Z]{2}$'),
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  provider_payload_sha256 CHAR(64) NOT NULL CHECK (provider_payload_sha256 ~ '^[0-9a-f]{64}$'),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL CHECK (updated_at >= created_at),
  UNIQUE (provider, provider_check_ref, provider_event_ref),
  CHECK (
    (evidence_status IN ('VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT')
      AND verified_country_code IS NOT NULL AND verified_at IS NOT NULL)
    OR evidence_status NOT IN ('VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT')
  ),
  CHECK (expires_at IS NULL OR verified_at IS NULL OR expires_at > verified_at),
  CHECK ((evidence_status='REVOKED') = (revoked_at IS NOT NULL))
);

CREATE INDEX ix_buyer_jurisdiction_evidence_owner_current
  ON buyer_jurisdiction_evidence(buyer_user_id, verified_at DESC, evidence_id)
  WHERE evidence_status IN ('VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT');

CREATE INDEX ix_buyer_jurisdiction_evidence_address
  ON buyer_jurisdiction_evidence(buyer_user_id,address_id,created_at DESC);

CREATE TABLE buyer_jurisdiction_webhook_inbox (
  inbox_id TEXT PRIMARY KEY NOT NULL
    CHECK (inbox_id ~ '^bwh_[A-Za-z0-9-]{1,120}$'),
  provider TEXT NOT NULL CHECK (provider IN ('SUMSUB')),
  provider_event_ref TEXT NOT NULL CHECK (char_length(provider_event_ref) BETWEEN 1 AND 255),
  provider_event_created_at TIMESTAMPTZ NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  signature_verified BOOLEAN NOT NULL CHECK (signature_verified = TRUE),
  sandbox_mode BOOLEAN NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED','APPLIED','REJECTED','RECONCILIATION_REQUIRED')),
  received_at TIMESTAMPTZ NOT NULL,
  processed_at TIMESTAMPTZ,
  outcome_code TEXT CHECK (outcome_code IS NULL OR char_length(outcome_code) BETWEEN 1 AND 128),
  UNIQUE (provider,provider_event_ref),
  CHECK ((processing_status='RECEIVED' AND processed_at IS NULL)
    OR (processing_status<>'RECEIVED' AND processed_at IS NOT NULL))
);

CREATE INDEX ix_buyer_jurisdiction_webhook_inbox_pending
  ON buyer_jurisdiction_webhook_inbox(processing_status,received_at,inbox_id);

CREATE TABLE buyer_jurisdiction_webhook_conflicts (
  conflict_id TEXT PRIMARY KEY NOT NULL
    CHECK (conflict_id ~ '^bconf_[A-Za-z0-9-]{1,120}$'),
  provider TEXT NOT NULL CHECK (provider IN ('SUMSUB')),
  provider_event_ref TEXT NOT NULL CHECK (char_length(provider_event_ref) BETWEEN 1 AND 255),
  first_payload_sha256 CHAR(64) NOT NULL CHECK (first_payload_sha256 ~ '^[0-9a-f]{64}$'),
  incoming_payload_sha256 CHAR(64) NOT NULL CHECK (incoming_payload_sha256 ~ '^[0-9a-f]{64}$'),
  occurrence_count BIGINT NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  first_seen_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL CHECK (last_seen_at >= first_seen_at),
  UNIQUE (provider,provider_event_ref,incoming_payload_sha256),
  CHECK (first_payload_sha256 <> incoming_payload_sha256)
);

CREATE INDEX ix_buyer_jurisdiction_webhook_conflicts_event
  ON buyer_jurisdiction_webhook_conflicts(provider,provider_event_ref,last_seen_at);


-- Preserve source identity, ciphertext, provider receipts and adverse decisions.
CREATE FUNCTION w07_d104_buyer_jurisdiction_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  CASE TG_ARGV[0]
    WHEN 'billing_address_identity_immutable' THEN
      IF NEW.address_id IS DISTINCT FROM OLD.address_id
        OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id
        OR NEW.address_version IS DISTINCT FROM OLD.address_version
        OR NEW.country_code IS DISTINCT FROM OLD.country_code
        OR NEW.encrypted_address IS DISTINCT FROM OLD.encrypted_address
        OR NEW.encryption_key_version IS DISTINCT FROM OLD.encryption_key_version
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'buyer billing address identity and ciphertext are immutable' USING ERRCODE='23514';
      END IF;
      IF NOT (
        (OLD.declaration_status='DECLARED_UNVERIFIED' AND NEW.declaration_status IN ('DECLARED_UNVERIFIED','SUPERSEDED','DELETED'))
        OR (OLD.declaration_status='SUPERSEDED' AND NEW.declaration_status IN ('SUPERSEDED','DELETED'))
        OR (OLD.declaration_status='DELETED' AND NEW.declaration_status='DELETED')
      ) OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'invalid buyer billing address state transition' USING ERRCODE='23514';
      END IF;
    WHEN 'jurisdiction_evidence_identity_immutable' THEN
      IF NEW.evidence_id IS DISTINCT FROM OLD.evidence_id
        OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id
        OR NEW.address_id IS DISTINCT FROM OLD.address_id
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.provider_applicant_ref IS DISTINCT FROM OLD.provider_applicant_ref
        OR NEW.provider_check_ref IS DISTINCT FROM OLD.provider_check_ref
        OR NEW.provider_event_ref IS DISTINCT FROM OLD.provider_event_ref
        OR NEW.provider_event_created_at IS DISTINCT FROM OLD.provider_event_created_at
        OR NEW.evidence_method IS DISTINCT FROM OLD.evidence_method
        OR NEW.verified_country_code IS DISTINCT FROM OLD.verified_country_code
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
        OR NEW.provider_payload_sha256 IS DISTINCT FROM OLD.provider_payload_sha256
        OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'buyer jurisdiction evidence source facts are immutable' USING ERRCODE='23514';
      END IF;
      IF NOT (
        (OLD.evidence_status='VERIFIED_DOCUMENT' AND NEW.evidence_status IN ('VERIFIED_DOCUMENT','EXPIRED','REVOKED','MANUAL_REVIEW'))
        OR (OLD.evidence_status='VERIFIED_NON_DOCUMENT' AND NEW.evidence_status IN ('VERIFIED_NON_DOCUMENT','EXPIRED','REVOKED','MANUAL_REVIEW'))
        OR (OLD.evidence_status='MANUAL_REVIEW' AND NEW.evidence_status IN ('MANUAL_REVIEW','REVOKED','EXPIRED'))
        OR (OLD.evidence_status=NEW.evidence_status AND OLD.evidence_status IN ('VERIFICATION_PENDING','REJECTED','EXPIRED','REVOKED'))
      ) OR NEW.version<>OLD.version+1 OR NEW.updated_at<=OLD.updated_at THEN
        RAISE EXCEPTION 'invalid buyer jurisdiction evidence state transition' USING ERRCODE='23514';
      END IF;
      IF (NEW.evidence_status='REVOKED') <> (NEW.revoked_at IS NOT NULL) THEN
        RAISE EXCEPTION 'revoked evidence requires revoked_at' USING ERRCODE='23514';
      END IF;
    WHEN 'webhook_inbox_identity_immutable' THEN
      IF NEW.inbox_id IS DISTINCT FROM OLD.inbox_id
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.provider_event_ref IS DISTINCT FROM OLD.provider_event_ref
        OR NEW.provider_event_created_at IS DISTINCT FROM OLD.provider_event_created_at
        OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
        OR NEW.signature_verified IS DISTINCT FROM OLD.signature_verified
        OR NEW.sandbox_mode IS DISTINCT FROM OLD.sandbox_mode
        OR NEW.received_at IS DISTINCT FROM OLD.received_at THEN
        RAISE EXCEPTION 'buyer jurisdiction webhook receipt is immutable' USING ERRCODE='23514';
      END IF;
      IF OLD.processing_status<>'RECEIVED'
        OR NEW.processing_status NOT IN ('APPLIED','REJECTED','RECONCILIATION_REQUIRED')
        OR NEW.processed_at IS NULL THEN
        RAISE EXCEPTION 'buyer jurisdiction webhook receipt state is immutable after processing' USING ERRCODE='23514';
      END IF;
    WHEN 'webhook_inbox_retained' THEN
      RAISE EXCEPTION 'buyer jurisdiction webhook receipts are retained for reconciliation' USING ERRCODE='23514';
    WHEN 'webhook_conflicts_retained' THEN
      RAISE EXCEPTION 'buyer jurisdiction webhook conflicts are retained for reconciliation' USING ERRCODE='23514';
    WHEN 'webhook_conflict_identity_immutable' THEN
      IF NEW.conflict_id IS DISTINCT FROM OLD.conflict_id
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.provider_event_ref IS DISTINCT FROM OLD.provider_event_ref
        OR NEW.first_payload_sha256 IS DISTINCT FROM OLD.first_payload_sha256
        OR NEW.incoming_payload_sha256 IS DISTINCT FROM OLD.incoming_payload_sha256
        OR NEW.first_seen_at IS DISTINCT FROM OLD.first_seen_at
        OR NEW.occurrence_count<>OLD.occurrence_count+1
        OR NEW.last_seen_at<OLD.last_seen_at THEN
        RAISE EXCEPTION 'buyer jurisdiction webhook conflict must be retained and incremented' USING ERRCODE='23514';
      END IF;
  END CASE;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_buyer_billing_addresses_identity
BEFORE UPDATE ON buyer_billing_addresses
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('billing_address_identity_immutable');

CREATE TRIGGER trg_buyer_jurisdiction_evidence_identity
BEFORE UPDATE ON buyer_jurisdiction_evidence
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('jurisdiction_evidence_identity_immutable');

CREATE TRIGGER trg_buyer_jurisdiction_webhook_inbox_identity
BEFORE UPDATE ON buyer_jurisdiction_webhook_inbox
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('webhook_inbox_identity_immutable');

CREATE TRIGGER trg_buyer_jurisdiction_webhook_conflicts_identity
BEFORE UPDATE ON buyer_jurisdiction_webhook_conflicts
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('webhook_conflict_identity_immutable');

CREATE TRIGGER trg_buyer_jurisdiction_webhook_inbox_retained
BEFORE DELETE ON buyer_jurisdiction_webhook_inbox
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('webhook_inbox_retained');

CREATE TRIGGER trg_buyer_jurisdiction_webhook_conflicts_retained
BEFORE DELETE ON buyer_jurisdiction_webhook_conflicts
FOR EACH ROW EXECUTE FUNCTION w07_d104_buyer_jurisdiction_guard('webhook_conflicts_retained');
