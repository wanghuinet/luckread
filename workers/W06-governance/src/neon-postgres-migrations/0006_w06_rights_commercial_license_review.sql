-- NEON_D1_03_W06_RIGHTS_COMMERCIAL_LICENSE_REVIEW_V1
-- W06-owned application and independent review lifecycle for single-article sale rights.
-- Local PostgreSQL rehearsal only; no remote DDL or production cutover is authorized.

CREATE TABLE rights_commercial_license_requests (
  request_id TEXT PRIMARY KEY NOT NULL,
  work_ref TEXT NOT NULL,
  content_version BIGINT NOT NULL CHECK (content_version >= 1),
  licensor_ref TEXT NOT NULL,
  applicant_user_id TEXT NOT NULL,
  rights_basis TEXT NOT NULL CHECK (rights_basis IN ('AUTHORSHIP','ASSIGNMENT','EXCLUSIVE_LICENSE','NON_EXCLUSIVE_LICENSE','PUBLIC_DOMAIN','OTHER_DOCUMENTED_BASIS')),
  use_case TEXT NOT NULL CHECK (use_case = 'SINGLE_ARTICLE_SALE'),
  territory_codes_json JSONB NOT NULL CHECK (jsonb_typeof(territory_codes_json)='array' AND jsonb_array_length(territory_codes_json)>0),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array' AND jsonb_array_length(evidence_refs_json)>0),
  status TEXT NOT NULL CHECK (status IN ('PENDING','NEEDS_INFORMATION','APPROVED','REJECTED','DISPUTED','REVOKED','EXPIRED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at)
);
CREATE INDEX ix_rights_license_requests_review_queue
  ON rights_commercial_license_requests(status,created_at,request_id);
CREATE INDEX ix_rights_license_requests_exact_scope
  ON rights_commercial_license_requests(work_ref,content_version,licensor_ref,use_case,status);

CREATE TABLE rights_commercial_license_review_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  request_version BIGINT NOT NULL CHECK (request_version >= 1),
  work_ref TEXT NOT NULL,
  content_version BIGINT NOT NULL CHECK (content_version >= 1),
  licensor_ref TEXT NOT NULL,
  use_case TEXT NOT NULL CHECK (use_case='SINGLE_ARTICLE_SALE'),
  territory_codes_json JSONB NOT NULL CHECK (jsonb_typeof(territory_codes_json)='array' AND jsonb_array_length(territory_codes_json)>0),
  outcome TEXT NOT NULL CHECK (outcome IN ('APPROVED','REJECTED','NEEDS_INFORMATION','DISPUTED','REVOKED','EXPIRED')),
  reviewer_user_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  evidence_refs_json JSONB NOT NULL CHECK (jsonb_typeof(evidence_refs_json)='array'),
  effective_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (expires_at IS NULL OR expires_at > effective_at),
  UNIQUE(request_id,request_version)
);
CREATE INDEX ix_rights_commercial_license_review_decisions_exact
  ON rights_commercial_license_review_decisions(work_ref,content_version,licensor_ref,use_case,created_at DESC);

CREATE TABLE rights_commercial_license_request_idempotency (
  applicant_user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(applicant_user_id,idempotency_key)
);

CREATE FUNCTION w06_rights_commercial_license_review_decisions_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'rights commercial license review decisions are append-only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER rights_commercial_license_review_decisions_no_update
BEFORE UPDATE ON rights_commercial_license_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_commercial_license_review_decisions_immutable();
CREATE TRIGGER rights_commercial_license_review_decisions_no_delete
BEFORE DELETE ON rights_commercial_license_review_decisions
FOR EACH ROW EXECUTE FUNCTION w06_rights_commercial_license_review_decisions_immutable();

COMMENT ON TABLE rights_commercial_license_requests IS 'W06 rights application bound to exact work/content version, licensor, use case, territory and evidence.';
COMMENT ON TABLE rights_commercial_license_review_decisions IS 'Append-only independent W06 reviewer decisions; applicant cannot review own request.';
