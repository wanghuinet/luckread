-- GENERATED FILE
-- Source authority: workers/W02-identity/migrations/0007_l8_genesis_bootstrap_audit.sql
-- Change control: docs/change-control/CC-L8-GENESIS-BOOTSTRAP-OUT-OF-BAND-APPROVAL-2026-10-24.md
-- This additive PostgreSQL migration is deliberately outside the reviewed fourteen-entry D1-01 shared ledger.
-- Apply only after the L8-specific schema change is independently reviewed and released.
-- The singleton row is permanent: UPDATE, DELETE and TRUNCATE are rejected by database triggers.
-- No account, MFA factor, session or business data is imported.
-- Generator: workers/W02-identity/scripts/neon/generate-l8-genesis-bootstrap-postgres-migration.mjs
-- Do not hand-edit. Regenerate from the canonical D1 source migration.

CREATE OR REPLACE FUNCTION l8_bootstrap_jsonb_object_key_count(input_value JSONB)
RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $function$
DECLARE
  key_count INTEGER;
BEGIN
  IF jsonb_typeof(input_value) <> 'object' THEN RETURN 0; END IF;
  SELECT count(*)::INTEGER INTO key_count FROM jsonb_object_keys(input_value);
  RETURN key_count;
END;
$function$;

CREATE OR REPLACE FUNCTION l8_bootstrap_jsonb_array_item_count(input_value JSONB)
RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $function$
BEGIN
  IF jsonb_typeof(input_value) <> 'array' THEN RETURN 0; END IF;
  RETURN jsonb_array_length(input_value);
END;
$function$;

CREATE OR REPLACE FUNCTION l8_bootstrap_valid_dual_approval_evidence(
  approved_reviewers JSONB,
  reviewer_permissions JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $function$
DECLARE
  reviewer_names TEXT[];
  matched_permissions INTEGER;
BEGIN
  IF jsonb_typeof(approved_reviewers) <> 'array'
    OR l8_bootstrap_jsonb_array_item_count(approved_reviewers) <> 2
    OR jsonb_typeof(reviewer_permissions) <> 'object'
    OR l8_bootstrap_jsonb_object_key_count(reviewer_permissions) <> 2
  THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(approved_reviewers) AS item(value)
    WHERE jsonb_typeof(item.value) <> 'string'
  ) THEN
    RETURN FALSE;
  END IF;

  SELECT array_agg(value ORDER BY ordinal)
  INTO reviewer_names
  FROM jsonb_array_elements_text(approved_reviewers)
    WITH ORDINALITY AS item(value, ordinal);

  IF reviewer_names[1] !~ '^[a-z0-9-]{1,39}  bootstrap_key TEXT NOT NULL PRIMARY KEY CHECK (bootstrap_key = 'first-l8'),
  operation TEXT NOT NULL CHECK (operation = 'INITIAL_L8_BOOTSTRAP'),
  request_pr_number INTEGER NOT NULL CHECK (request_pr_number BETWEEN 1 AND 2147483647),
  request_head_sha TEXT NOT NULL CHECK (request_head_sha ~ '^[0-9a-f]{40}$'),
  request_merge_sha TEXT NOT NULL CHECK (request_merge_sha ~ '^[0-9a-f]{40}$'),
  target_user_id TEXT NOT NULL CHECK (length(target_user_id) BETWEEN 8 AND 128),
  role_assignment_id TEXT NOT NULL UNIQUE,
  nonce_sha256 TEXT NOT NULL UNIQUE CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  approved_reviewers_json JSONB NOT NULL CHECK (jsonb_typeof(approved_reviewers_json) = 'array' AND l8_bootstrap_jsonb_array_item_count(approved_reviewers_json) = 2),
  reviewer_permissions_json JSONB NOT NULL CHECK (jsonb_typeof(reviewer_permissions_json) = 'object' AND l8_bootstrap_jsonb_object_key_count(reviewer_permissions_json) = 2),
  workflow_run_id TEXT NOT NULL CHECK (workflow_run_id ~ '^[0-9]+$'),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (valid_until > valid_from),
  CHECK (l8_bootstrap_valid_dual_approval_evidence(approved_reviewers_json, reviewer_permissions_json))
);

CREATE INDEX l8_genesis_bootstrap_audit_target_idx
  ON l8_genesis_bootstrap_audit(target_user_id);

CREATE OR REPLACE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'L8_BOOTSTRAP_AUDIT_IMMUTABLE';
END;
$function$;

CREATE TRIGGER l8_genesis_bootstrap_audit_no_update_or_delete
BEFORE UPDATE OR DELETE ON l8_genesis_bootstrap_audit
FOR EACH ROW EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

CREATE TRIGGER l8_genesis_bootstrap_audit_no_truncate
BEFORE TRUNCATE ON l8_genesis_bootstrap_audit
FOR EACH STATEMENT EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

    OR reviewer_names[2] !~ '^[a-z0-9-]{1,39}  bootstrap_key TEXT NOT NULL PRIMARY KEY CHECK (bootstrap_key = 'first-l8'),
  operation TEXT NOT NULL CHECK (operation = 'INITIAL_L8_BOOTSTRAP'),
  request_pr_number INTEGER NOT NULL CHECK (request_pr_number BETWEEN 1 AND 2147483647),
  request_head_sha TEXT NOT NULL CHECK (request_head_sha ~ '^[0-9a-f]{40}$'),
  request_merge_sha TEXT NOT NULL CHECK (request_merge_sha ~ '^[0-9a-f]{40}$'),
  target_user_id TEXT NOT NULL CHECK (length(target_user_id) BETWEEN 8 AND 128),
  role_assignment_id TEXT NOT NULL UNIQUE,
  nonce_sha256 TEXT NOT NULL UNIQUE CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  approved_reviewers_json JSONB NOT NULL CHECK (jsonb_typeof(approved_reviewers_json) = 'array' AND l8_bootstrap_jsonb_array_item_count(approved_reviewers_json) = 1),
  reviewer_permissions_json JSONB NOT NULL CHECK (jsonb_typeof(reviewer_permissions_json) = 'object' AND l8_bootstrap_jsonb_object_key_count(reviewer_permissions_json) = 1),
  workflow_run_id TEXT NOT NULL CHECK (workflow_run_id ~ '^[0-9]+$'),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (valid_until > valid_from)
);

CREATE INDEX l8_genesis_bootstrap_audit_target_idx
  ON l8_genesis_bootstrap_audit(target_user_id);

CREATE OR REPLACE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'L8_BOOTSTRAP_AUDIT_IMMUTABLE';
END;
$function$;

CREATE TRIGGER l8_genesis_bootstrap_audit_no_update_or_delete
BEFORE UPDATE OR DELETE ON l8_genesis_bootstrap_audit
FOR EACH ROW EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

CREATE TRIGGER l8_genesis_bootstrap_audit_no_truncate
BEFORE TRUNCATE ON l8_genesis_bootstrap_audit
FOR EACH STATEMENT EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

    OR reviewer_names[1] >= reviewer_names[2]
  THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_each_text(reviewer_permissions) AS permission(login, permission_level)
    WHERE login !~ '^[a-z0-9-]{1,39}  bootstrap_key TEXT NOT NULL PRIMARY KEY CHECK (bootstrap_key = 'first-l8'),
  operation TEXT NOT NULL CHECK (operation = 'INITIAL_L8_BOOTSTRAP'),
  request_pr_number INTEGER NOT NULL CHECK (request_pr_number BETWEEN 1 AND 2147483647),
  request_head_sha TEXT NOT NULL CHECK (request_head_sha ~ '^[0-9a-f]{40}$'),
  request_merge_sha TEXT NOT NULL CHECK (request_merge_sha ~ '^[0-9a-f]{40}$'),
  target_user_id TEXT NOT NULL CHECK (length(target_user_id) BETWEEN 8 AND 128),
  role_assignment_id TEXT NOT NULL UNIQUE,
  nonce_sha256 TEXT NOT NULL UNIQUE CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  approved_reviewers_json JSONB NOT NULL CHECK (jsonb_typeof(approved_reviewers_json) = 'array' AND l8_bootstrap_jsonb_array_item_count(approved_reviewers_json) = 1),
  reviewer_permissions_json JSONB NOT NULL CHECK (jsonb_typeof(reviewer_permissions_json) = 'object' AND l8_bootstrap_jsonb_object_key_count(reviewer_permissions_json) = 1),
  workflow_run_id TEXT NOT NULL CHECK (workflow_run_id ~ '^[0-9]+$'),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (valid_until > valid_from)
);

CREATE INDEX l8_genesis_bootstrap_audit_target_idx
  ON l8_genesis_bootstrap_audit(target_user_id);

CREATE OR REPLACE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'L8_BOOTSTRAP_AUDIT_IMMUTABLE';
END;
$function$;

CREATE TRIGGER l8_genesis_bootstrap_audit_no_update_or_delete
BEFORE UPDATE OR DELETE ON l8_genesis_bootstrap_audit
FOR EACH ROW EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

CREATE TRIGGER l8_genesis_bootstrap_audit_no_truncate
BEFORE TRUNCATE ON l8_genesis_bootstrap_audit
FOR EACH STATEMENT EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

      OR permission_level IS NULL
      OR permission_level NOT IN ('admin', 'maintain')
  ) THEN
    RETURN FALSE;
  END IF;

  SELECT count(*)::INTEGER
  INTO matched_permissions
  FROM jsonb_each_text(reviewer_permissions) AS permission(login, permission_level)
  WHERE login = ANY(reviewer_names);

  RETURN matched_permissions = 2;
END;
$function$;

CREATE TABLE l8_genesis_bootstrap_audit (
  bootstrap_key TEXT NOT NULL PRIMARY KEY CHECK (bootstrap_key = 'first-l8'),
  operation TEXT NOT NULL CHECK (operation = 'INITIAL_L8_BOOTSTRAP'),
  request_pr_number INTEGER NOT NULL CHECK (request_pr_number BETWEEN 1 AND 2147483647),
  request_head_sha TEXT NOT NULL CHECK (request_head_sha ~ '^[0-9a-f]{40}$'),
  request_merge_sha TEXT NOT NULL CHECK (request_merge_sha ~ '^[0-9a-f]{40}$'),
  target_user_id TEXT NOT NULL CHECK (length(target_user_id) BETWEEN 8 AND 128),
  role_assignment_id TEXT NOT NULL UNIQUE,
  nonce_sha256 TEXT NOT NULL UNIQUE CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  approved_reviewers_json JSONB NOT NULL CHECK (jsonb_typeof(approved_reviewers_json) = 'array' AND l8_bootstrap_jsonb_array_item_count(approved_reviewers_json) = 1),
  reviewer_permissions_json JSONB NOT NULL CHECK (jsonb_typeof(reviewer_permissions_json) = 'object' AND l8_bootstrap_jsonb_object_key_count(reviewer_permissions_json) = 1),
  workflow_run_id TEXT NOT NULL CHECK (workflow_run_id ~ '^[0-9]+$'),
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (valid_until > valid_from)
);

CREATE INDEX l8_genesis_bootstrap_audit_target_idx
  ON l8_genesis_bootstrap_audit(target_user_id);

CREATE OR REPLACE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'L8_BOOTSTRAP_AUDIT_IMMUTABLE';
END;
$function$;

CREATE TRIGGER l8_genesis_bootstrap_audit_no_update_or_delete
BEFORE UPDATE OR DELETE ON l8_genesis_bootstrap_audit
FOR EACH ROW EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();

CREATE TRIGGER l8_genesis_bootstrap_audit_no_truncate
BEFORE TRUNCATE ON l8_genesis_bootstrap_audit
FOR EACH STATEMENT EXECUTE FUNCTION reject_l8_genesis_bootstrap_audit_mutation_fn();
