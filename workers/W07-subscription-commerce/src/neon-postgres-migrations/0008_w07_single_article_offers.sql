-- GENERATED FILE. Do not hand-edit.
-- Regenerate with scripts/neon/generate-w07-single-article-offers-postgres-migration.mjs.
-- Source template: scripts/neon/templates/w07-single-article-offers-postgres.sql.

-- W07 D1-01 single-article offer catalogue and immutable version snapshots.
-- Commercial offer authority only. Order/payment/refund facts remain in D1-04.
-- W03 content identity and W06 rights decisions are opaque references; no cross-domain FKs.
BEGIN;

CREATE TABLE article_offers (
  offer_id TEXT PRIMARY KEY NOT NULL
    CHECK (length(offer_id) BETWEEN 1 AND 256),
  content_id TEXT NOT NULL
    CHECK (length(content_id) BETWEEN 1 AND 256),
  creator_id TEXT NOT NULL
    CHECK (length(creator_id) BETWEEN 1 AND 256),
  current_version INTEGER NOT NULL DEFAULT 1
    CHECK (current_version > 0),
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'RIGHTS_PENDING', 'READY_TO_PUBLISH', 'ACTIVE',
      'SUSPENDED', 'REJECTED', 'EXPIRED', 'REVOKED', 'WITHDRAWN')),
  version INTEGER NOT NULL DEFAULT 1
    CHECK (version > 0),
  created_by TEXT NOT NULL
    CHECK (length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (updated_at >= created_at)
);

CREATE UNIQUE INDEX ux_article_offers_content_creator
  ON article_offers (content_id, creator_id)
  WHERE status NOT IN ('WITHDRAWN', 'REJECTED');

CREATE INDEX ix_article_offers_creator_status_updated
  ON article_offers (creator_id, status, updated_at DESC, offer_id);
CREATE INDEX ix_article_offers_content_status
  ON article_offers (content_id, status);

CREATE TABLE article_offer_versions (
  offer_id TEXT NOT NULL,
  offer_version INTEGER NOT NULL CHECK (offer_version > 0),
  content_version TEXT NOT NULL
    CHECK (length(content_version) BETWEEN 1 AND 256),
  ip_id TEXT CHECK (ip_id IS NULL OR length(ip_id) BETWEEN 1 AND 256),
  ip_authority_snapshots_json TEXT
    CHECK (ip_authority_snapshots_json IS NULL OR
      (length(ip_authority_snapshots_json) BETWEEN 2 AND 32768
       AND jsonb_typeof(ip_authority_snapshots_json::jsonb) = 'array'
       AND jsonb_array_length(ip_authority_snapshots_json::jsonb) > 0)),
  price_minor INTEGER NOT NULL
    CHECK (price_minor BETWEEN 1 AND 2147483647),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  territory_codes_json TEXT NOT NULL
    CHECK (length(territory_codes_json) BETWEEN 2 AND 4096
      AND jsonb_typeof(territory_codes_json::jsonb) = 'array'
      AND jsonb_array_length(territory_codes_json::jsonb) > 0),
  rights_decision_id TEXT
    CHECK (rights_decision_id IS NULL OR length(rights_decision_id) BETWEEN 1 AND 256),
  rights_decision_version INTEGER
    CHECK (rights_decision_version IS NULL OR rights_decision_version > 0),
  price_decision_ref TEXT
    CHECK (price_decision_ref IS NULL OR length(price_decision_ref) BETWEEN 1 AND 256),
  created_by TEXT NOT NULL CHECK (length(created_by) BETWEEN 1 AND 256),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (offer_id, offer_version),
  CONSTRAINT article_offer_versions_offer_fkey
    FOREIGN KEY (offer_id) REFERENCES article_offers(offer_id) ON DELETE RESTRICT,
  CONSTRAINT article_offer_versions_ip_authority_pair_check CHECK (
    (ip_id IS NULL AND ip_authority_snapshots_json IS NULL)
    OR (ip_id IS NOT NULL AND ip_authority_snapshots_json IS NOT NULL)
  ),
  CONSTRAINT article_offer_versions_rights_pair_check CHECK (
    (rights_decision_id IS NULL AND rights_decision_version IS NULL)
    OR (rights_decision_id IS NOT NULL AND rights_decision_version IS NOT NULL)
  )
);

CREATE INDEX ix_article_offer_versions_created
  ON article_offer_versions (offer_id, created_at DESC, offer_version DESC);

CREATE TABLE article_offer_idempotency_receipts (
  receipt_id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 256),
  idempotency_key_hash TEXT NOT NULL CHECK (length(idempotency_key_hash) = 64),
  request_fingerprint TEXT NOT NULL CHECK (length(request_fingerprint) = 64),
  offer_id TEXT NOT NULL,
  offer_version INTEGER NOT NULL CHECK (offer_version > 0),
  response_json JSONB NOT NULL CHECK (jsonb_typeof(response_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT article_offer_receipts_offer_version_fkey
    FOREIGN KEY (offer_id, offer_version)
    REFERENCES article_offer_versions(offer_id, offer_version) ON DELETE RESTRICT,
  UNIQUE (actor_id, idempotency_key_hash)
);

CREATE INDEX ix_article_offer_receipts_offer_created
  ON article_offer_idempotency_receipts (offer_id, created_at DESC);

CREATE TABLE article_offer_audit (
  event_id TEXT PRIMARY KEY NOT NULL,
  offer_id TEXT NOT NULL,
  offer_version INTEGER NOT NULL CHECK (offer_version > 0),
  actor_id TEXT NOT NULL CHECK (length(actor_id) BETWEEN 1 AND 256),
  operation TEXT NOT NULL CHECK (operation IN
    ('CREATED', 'REVISED', 'RIGHTS_SUBMITTED', 'RIGHTS_APPROVED', 'PUBLISHED', 'SUSPENDED',
     'REJECTED', 'EXPIRED', 'REVOKED', 'WITHDRAWN')),
  from_status TEXT,
  to_status TEXT NOT NULL CHECK (to_status IN
    ('DRAFT', 'RIGHTS_PENDING', 'READY_TO_PUBLISH', 'ACTIVE',
     'SUSPENDED', 'REJECTED', 'EXPIRED', 'REVOKED', 'WITHDRAWN')),
  request_id TEXT NOT NULL CHECK (length(request_id) BETWEEN 1 AND 256),
  correlation_id TEXT NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 256),
  occurred_at TIMESTAMPTZ NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata_json) = 'object'),
  CONSTRAINT article_offer_audit_offer_version_fkey
    FOREIGN KEY (offer_id, offer_version)
    REFERENCES article_offer_versions(offer_id, offer_version) ON DELETE RESTRICT
);

CREATE INDEX ix_article_offer_audit_offer_time
  ON article_offer_audit (offer_id, occurred_at, event_id);

CREATE FUNCTION w07_reject_article_offer_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'article offer versions are immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER article_offer_versions_no_update_delete
BEFORE UPDATE OR DELETE ON article_offer_versions
FOR EACH ROW EXECUTE FUNCTION w07_reject_article_offer_version_mutation();

CREATE FUNCTION w07_reject_article_offer_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'article offer audit is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER article_offer_audit_no_update_delete
BEFORE UPDATE OR DELETE ON article_offer_audit
FOR EACH ROW EXECUTE FUNCTION w07_reject_article_offer_audit_mutation();

CREATE FUNCTION w07_reject_article_offer_audit_truncate()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'article offer audit cannot be truncated' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER article_offer_audit_no_truncate
BEFORE TRUNCATE ON article_offer_audit
FOR EACH STATEMENT EXECUTE FUNCTION w07_reject_article_offer_audit_truncate();

COMMIT;
