-- Local PostgreSQL 18 rehearsal assertions for W06 single-content-sale rights schema.
-- Runs only against the disposable CI database; inserts are rolled back.
BEGIN;
DO $$
DECLARE
  v_count integer;
BEGIN
  IF to_regclass('public.rights_records') IS NULL
     OR to_regclass('public.rights_commercial_licenses') IS NULL
     OR to_regclass('public.rights_license_decisions') IS NULL THEN
    RAISE EXCEPTION 'W06_RIGHTS_TABLES_MISSING';
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger
   WHERE tgname IN ('rights_license_decisions_no_update','rights_license_decisions_no_delete')
     AND NOT tgisinternal;
  IF v_count <> 2 THEN RAISE EXCEPTION 'W06_RIGHTS_APPEND_ONLY_TRIGGERS_MISSING'; END IF;
END $$;

INSERT INTO rights_records
(rights_record_id,work_ref,content_version,claimant_ref,rights_basis,provenance_refs_json,verification_state,version,created_at,updated_at)
VALUES
('rr_rehearsal_0001','work_rehearsal_0001',1,'licensor_rehearsal_0001','AUTHORSHIP',
 '["evidence:authorship:rehearsal"]'::jsonb,'VERIFIED',1,now(),now());

INSERT INTO rights_commercial_licenses
(license_id,rights_record_id,licensor_ref,licensee_ref,work_ref,content_version,use_case,territory_codes_json,effective_at,expires_at,status,evidence_refs_json,version,created_at,updated_at)
VALUES
('rcl_rehearsal_0001','rr_rehearsal_0001','licensor_rehearsal_0001','luckread_platform',
 'work_rehearsal_0001',1,'SINGLE_ARTICLE_SALE','["SG","US-CA"]'::jsonb,now()-interval '1 day',NULL,
 'APPROVED','["evidence:license:rehearsal"]'::jsonb,1,now(),now());

INSERT INTO rights_license_decisions
(decision_id,license_id,license_version,work_ref,content_version,licensor_ref,use_case,territory_code,outcome,reason_code,evidence_version,effective_at,expires_at,created_at)
VALUES
('rld_rehearsal_0001','rcl_rehearsal_0001',1,'work_rehearsal_0001',1,'licensor_rehearsal_0001',
 'SINGLE_ARTICLE_SALE','SG','APPROVED','LICENSE_VERIFIED',1,now()-interval '1 day',NULL,now());

DO $$
BEGIN
  BEGIN
    UPDATE rights_license_decisions SET reason_code='MUTATED' WHERE decision_id='rld_rehearsal_0001';
    RAISE EXCEPTION 'W06_RIGHTS_DECISION_UPDATE_WAS_NOT_BLOCKED';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM rights_license_decisions WHERE decision_id='rld_rehearsal_0001';
    RAISE EXCEPTION 'W06_RIGHTS_DECISION_DELETE_WAS_NOT_BLOCKED';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO rights_commercial_licenses
    (license_id,rights_record_id,licensor_ref,licensee_ref,work_ref,content_version,use_case,territory_codes_json,effective_at,status,evidence_refs_json,version,created_at,updated_at)
    VALUES ('rcl_invalid_0001','rr_rehearsal_0001','licensor_rehearsal_0001','luckread_platform',
      'work_rehearsal_0001',1,'MEMBERSHIP','["SG"]'::jsonb,now(),'APPROVED','["evidence"]'::jsonb,1,now(),now());
    RAISE EXCEPTION 'W06_RIGHTS_USE_CASE_SCOPE_WAS_NOT_ENFORCED';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
ROLLBACK;
