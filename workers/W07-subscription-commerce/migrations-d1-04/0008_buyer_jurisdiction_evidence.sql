-- W07 D1-04 finance-domain Neon migration: buyer jurisdiction evidence foundation.
-- Minimal evidence metadata only. Raw addresses/documents/provider payloads are never stored here.
CREATE TABLE IF NOT EXISTS buyer_jurisdiction_evidence (
  evidence_id TEXT PRIMARY KEY,
  buyer_user_id TEXT NOT NULL,
  address_version BIGINT NOT NULL CHECK (address_version > 0),
  provider TEXT NOT NULL CHECK (provider IN ('SUMSUB')),
  provider_applicant_ref TEXT NOT NULL,
  provider_check_ref TEXT,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('DECLARED_UNVERIFIED','DOCUMENT_POA','NON_DOCUMENT_RESIDENCY')),
  status TEXT NOT NULL CHECK (status IN ('DECLARED_UNVERIFIED','VERIFICATION_PENDING','VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT','REJECTED','EXPIRED','REVOKED','MANUAL_REVIEW')),
  country_code CHAR(2),
  provider_event_ref TEXT,
  provider_event_created_at TIMESTAMPTZ,
  payload_sha256 CHAR(64),
  decision_ref TEXT,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT buyer_jurisdiction_evidence_country_format CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT buyer_jurisdiction_evidence_digest_format CHECK (payload_sha256 IS NULL OR payload_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT buyer_jurisdiction_evidence_verified_state CHECK (status NOT IN ('VERIFIED_DOCUMENT','VERIFIED_NON_DOCUMENT') OR (country_code IS NOT NULL AND verified_at IS NOT NULL AND provider_check_ref IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_buyer_jurisdiction_evidence_current ON buyer_jurisdiction_evidence (buyer_user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_buyer_jurisdiction_provider_event ON buyer_jurisdiction_evidence (provider, provider_event_ref) WHERE provider_event_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_buyer_jurisdiction_provider_applicant ON buyer_jurisdiction_evidence (provider, provider_applicant_ref);

-- Address content is encrypted by the application before insertion; no plaintext columns exist.
CREATE TABLE IF NOT EXISTS buyer_billing_address_ciphertexts (
  address_id TEXT PRIMARY KEY,
  buyer_user_id TEXT NOT NULL,
  address_version BIGINT NOT NULL CHECK (address_version > 0),
  ciphertext BYTEA NOT NULL,
  encryption_key_version TEXT NOT NULL,
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  postal_code_hmac CHAR(64),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at TIMESTAMPTZ,
  UNIQUE (buyer_user_id, address_version),
  CONSTRAINT buyer_billing_address_ciphertext_nonempty CHECK (octet_length(ciphertext) > 16),
  CONSTRAINT buyer_billing_address_hmac_format CHECK (postal_code_hmac IS NULL OR postal_code_hmac ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_buyer_billing_address_current ON buyer_billing_address_ciphertexts (buyer_user_id) WHERE is_current = TRUE;

CREATE TABLE IF NOT EXISTS buyer_jurisdiction_provider_webhook_inbox (
  provider TEXT NOT NULL CHECK (provider IN ('SUMSUB')),
  provider_event_ref TEXT NOT NULL,
  provider_applicant_ref TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_created_at TIMESTAMPTZ NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  processed_at TIMESTAMPTZ,
  processing_status TEXT NOT NULL CHECK (processing_status IN ('RECEIVED','PROCESSED','REJECTED','RETRY')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, provider_event_ref)
);
CREATE INDEX IF NOT EXISTS idx_buyer_jurisdiction_webhook_pending ON buyer_jurisdiction_provider_webhook_inbox (received_at) WHERE processed_at IS NULL;