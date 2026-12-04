-- NEON_D1_03_W06_RIGHTS_COMMERCIAL_LICENSE_V1
-- W06 is the sole rights/licensing authority. This schema is additive and local-rehearsal
-- only until the shared D1-03 migration admission and remote release gates pass.
-- W03 content and W07 commerce identifiers remain opaque; no cross-domain foreign keys.

CREATE TABLE rights_records (
  rights_record_id TEXT PRIMARY KEY NOT NULL,
  work_ref TEXT NOT NULL,
  content_version BIGINT NOT NULL CHECK (content_version >= 1),
  claimant_ref TEXT NOT NULL,
  rights_basis TEXT NOT NULL CHECK (rights_basis IN ('AUTHORSHIP','ASSIGNMENT','EXCLUSIVE_LICENSE','NON_EXCLUSIVE_LICENSE','PUBLIC_DOMAIN','OTHER_DOCUMENTED_BASIS')),
  provenance_refs_json JSONB NOT NULL CHECK (jsonb_typeof(provenance_refs_json) = 'array' AND jsonb_array_length(provenance_refs_json) > 0),
  verification_state TEXT NOT NULL CHECK (verification_state IN ('PENDING','VERIFIED','REJECTED','DISPUTED','REVOKED','EXPIRED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX ix_rights_records_work_state ON rights_records(work_ref, verification_state, updated_at DESC);

CREATE TABLE rights_commercial_licenses (
  license_id TEXT PRIMARY KEY NOT NULL,
  rights_record_id TEXT NOT NULL,
  licensor_ref TEXT NOT NULL,
  licensee_ref TEXT NOT NULL,
  work_ref TEXT NOT NULL,
  content_version BIGINT NOT NULL CHECK (content_version >= 1),
  use_case TEXT NOT NULL CHECK (use_case = 'SINGLE_ARTICLE_SALE'),
  territory_codes_json JSONB NOT NULL CHECK (jsonb_typeof(territory_codes_json) = 'array' AND jsonb_array_length(territory_codes_json) > 0),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  status TEXT NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','REVOKED','EXPIRED','DISPUTED')),
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json) = 'array' AND jsonb_array_length(evidence_refs_json) > 0),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at)
);
CREATE INDEX ix_rights_commercial_licenses_lookup
  ON rights_commercial_licenses(work_ref, licensor_ref, use_case, status, effective_at, expires_at);

CREATE TABLE rights_license_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  license_id TEXT NOT NULL,
  license_version BIGINT NOT NULL CHECK (license_version >= 1),
  work_ref TEXT NOT NULL,
  content_version BIGINT NOT NULL CHECK (content_version >= 1),
  licensor_ref TEXT NOT NULL,
  use_case TEXT NOT NULL CHECK (use_case = 'SINGLE_ARTICLE_SALE'),
  territory_code TEXT NOT NULL CHECK (territory_code = 'WORLDWIDE' OR territory_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?,
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','DENIED')),
  reason_code TEXT NOT NULL,
  evidence_version BIGINT NOT NULL CHECK (evidence_version >= 1),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at)
);
CREATE INDEX ix_rights_license_decisions_exact
  ON rights_license_decisions(work_ref, licensor_ref, use_case, territory_code, created_at DESC, decision_id DESC);

CREATE FUNCTION w06_rights_license_decisions_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'rights license decisions are append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER rights_license_decisions_no_update
BEFORE UPDATE ON rights_license_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_license_decisions_immutable();
CREATE TRIGGER rights_license_decisions_no_delete
BEFORE DELETE ON rights_license_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_license_decisions_immutable();

COMMENT ON TABLE rights_records IS 'W06 authoritative rights facts and provenance references; claimant registration alone is not verified ownership.';
COMMENT ON TABLE rights_commercial_licenses IS 'W06 commercial license scope and lifecycle. Only APPROVED, current, evidence-backed records may authorize use.';
COMMENT ON TABLE rights_license_decisions IS 'W06 append-only exact-scope rights decisions consumed by W07 through authenticated service transport.';
),
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','DENIED')),
  reason_code TEXT NOT NULL,
  evidence_version BIGINT NOT NULL CHECK (evidence_version >= 1),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at)
);
CREATE INDEX ix_rights_license_decisions_exact
  ON rights_license_decisions(work_ref, licensor_ref, use_case, territory_code, created_at DESC, decision_id DESC);

CREATE FUNCTION w06_rights_license_decisions_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'rights license decisions are append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER rights_license_decisions_no_update
BEFORE UPDATE ON rights_license_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_license_decisions_immutable();
CREATE TRIGGER rights_license_decisions_no_delete
BEFORE DELETE ON rights_license_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_license_decisions_immutable();

COMMENT ON TABLE rights_records IS 'W06 authoritative rights facts and provenance references; claimant registration alone is not verified ownership.';
COMMENT ON TABLE rights_commercial_licenses IS 'W06 commercial license scope and lifecycle. Only APPROVED, current, evidence-backed records may authorize use.';
COMMENT ON TABLE rights_license_decisions IS 'W06 append-only exact-scope rights decisions consumed by W07 through authenticated service transport.';
