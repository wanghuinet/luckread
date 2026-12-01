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
