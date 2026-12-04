\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  table_count INTEGER;
  index_count INTEGER;
  trigger_count INTEGER;
  trigger_function_count INTEGER;
  foreign_key_count INTEGER;
  constraint_index_count INTEGER;
BEGIN
  SELECT count(*) INTO table_count FROM pg_catalog.pg_tables WHERE schemaname='public';
  SELECT count(*) INTO index_count
    FROM pg_catalog.pg_class idx
    JOIN pg_catalog.pg_namespace n ON n.oid=idx.relnamespace
    JOIN pg_catalog.pg_index i ON i.indexrelid=idx.oid
    WHERE n.nspname='public' AND idx.relkind='i'
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conindid=idx.oid);
  SELECT count(*) INTO constraint_index_count FROM pg_catalog.pg_class idx
    JOIN pg_catalog.pg_namespace n ON n.oid=idx.relnamespace
    JOIN pg_catalog.pg_index i ON i.indexrelid=idx.oid
    WHERE n.nspname='public' AND idx.relkind='i'
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conindid=idx.oid);
  SELECT count(*) INTO trigger_count FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND NOT t.tgisinternal;
  SELECT count(*) INTO trigger_function_count FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname LIKE 'w07_d104_%';
  SELECT count(*) INTO foreign_key_count FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid=c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND c.contype='f';
  IF table_count<>28 OR index_count<>49 OR constraint_index_count<>50 OR trigger_count<>110 OR trigger_function_count<>10 OR foreign_key_count<>0 THEN
    RAISE EXCEPTION 'D1-04 cumulative catalog mismatch: tables %, explicit indexes %, triggers %, functions %, foreign keys %',
      table_count,index_count,trigger_count,trigger_function_count,foreign_key_count;
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_indexes WHERE schemaname='public' AND indexname IN (
    'ix_merchant_profiles_status_created','ix_merchant_stores_merchant_status_created',
    'ux_merchant_qualifications_jurisdiction','ix_merchant_qualifications_status_expiry',
    'ux_merchant_staff_active_user','ux_merchant_staff_active_owner',
    'ux_merchant_scopes_active_resource','ix_merchant_scopes_staff_status',
    'ix_creator_merchant_associations_creator_state','ux_merchant_market_admissions_creator_market_version',
    'ix_merchant_market_admissions_market_state','ix_jurisdiction_policy_market_effective',
    'ix_jurisdiction_policy_admission_tuple'
  ))<>13 THEN RAISE EXCEPTION 'Merchant/Seller explicit index inventory mismatch'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_indexes
    WHERE schemaname='public' AND indexname='ux_merchant_market_admissions_creator_market_version'
      AND indexdef LIKE '%(creator_id, market_code, declaration_version)%'
  ) THEN RAISE EXCEPTION 'Market admission uniqueness must be scoped to declaration_version, not row version'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='jurisdiction_policy_versions'
      AND column_name='policy_hash' AND data_type='text' AND is_nullable='NO'
  ) THEN RAISE EXCEPTION 'Jurisdiction policy content hash must be required text'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid=c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
    WHERE n.nspname='public' AND t.relname='jurisdiction_policy_versions'
      AND c.contype='c' AND pg_get_constraintdef(c.oid) LIKE '%policy_hash%'
  ) THEN RAISE EXCEPTION 'Jurisdiction policy content hash format constraint is required'; END IF;
END $$;

INSERT INTO merchant_profiles
(merchant_id,merchant_type,status,display_name,identity_ref,version,created_at,updated_at)
VALUES ('mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','BUSINESS','ACTIVE','Schema Test Merchant','identity-ref:test',1,now(),now());

INSERT INTO merchant_stores
(store_id,merchant_id,name,status,version,created_at,updated_at)
VALUES ('str_BBBBBBBBBBBBBBBBBBBBBBBBBB','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','Primary Store','OPEN',1,now(),now());

UPDATE merchant_profiles SET primary_store_id='str_BBBBBBBBBBBBBBBBBBBBBBBBBB',version=2,updated_at=now()+interval '1 second'
WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';

INSERT INTO merchant_qualifications
(qualification_id,merchant_id,capability,jurisdiction_country,status,evidence_ref,version,created_at,updated_at)
VALUES ('mql_CCCCCCCCCCCCCCCCCCCCCCCCCC','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','SUBSCRIPTION','US','APPROVED','evidence-ref:test',1,now(),now());

INSERT INTO merchant_staff
(staff_id,merchant_id,user_id,role,status,version,created_at,updated_at)
VALUES ('mst_DDDDDDDDDDDDDDDDDDDDDDDDDD','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','w02-user-1','OWNER','ACTIVE',1,now(),now());

INSERT INTO merchant_scopes
(scope_id,merchant_id,staff_id,scope_type,resource_id,access_level,status,version,created_at,updated_at)
VALUES ('msc_EEEEEEEEEEEEEEEEEEEEEEEEEE','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','mst_DDDDDDDDDDDDDDDDDDDDDDDDDD',
        'STORE','str_BBBBBBBBBBBBBBBBBBBBBBBBBB','MANAGE','ACTIVE',1,now(),now());

INSERT INTO jurisdiction_policy_versions
(policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,status,
 product_seller_role,tax_collection_role,tax_classification_ref,tax_calculation_provider_ref,
 psp_route_policy_ref,consumer_policy_ref,source_references,approval_ref,approved_by_user_id,
 effective_from,created_at)
VALUES ('jpv_US_MEMBERSHIP_INITIAL_V1','US','MEMBERSHIP','INITIAL',1,repeat('a',64),'DRAFT','CREATOR',
        'PLATFORM_DEEMED_SUPPLIER','tax-class:us-membership','tax-provider:us','psp-policy:us','consumer-policy:us',
        '[{"sourceType":"PROVIDER_CAPABILITY","jurisdiction":"US","capabilityType":"TAX_CALCULATION","providerId":"tax-provider","providerReference":"tax-provider:us","evidenceRef":"pcrd_tax_123456789012"},{"sourceType":"PROVIDER_CAPABILITY","jurisdiction":"US","capabilityType":"PAYMENT_PROCESSING","providerId":"psp-provider","providerReference":"psp-policy:us","evidenceRef":"pcrd_psp_123456789012"}]'::jsonb,NULL,NULL,now(),now());

INSERT INTO jurisdiction_policy_admission_receipts
(receipt_id,policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,
 policy_decision_id,tax_provider_id,tax_provider_reference,tax_capability_decision_id,
 psp_provider_id,psp_provider_reference,psp_capability_decision_id,admitted_by_user_id,
 request_id,correlation_id,idempotency_key,admitted_at)
VALUES ('jpar_us_initial_v1','jpv_US_MEMBERSHIP_INITIAL_V1','US','MEMBERSHIP','INITIAL',1,repeat('a',64),
 'jprd_123456789012','tax-provider','tax-provider:us','pcrd_tax_123456789012',
 'psp-provider','psp-policy:us','pcrd_psp_123456789012','w06-reviewer-1',
 'req_receipt_test','corr_receipt_test','receipt-test-1',now());

DO $$
BEGIN
  BEGIN
    INSERT INTO jurisdiction_policy_admission_receipts
    (receipt_id,policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,
     policy_decision_id,tax_provider_id,tax_provider_reference,tax_capability_decision_id,
     psp_provider_id,psp_provider_reference,psp_capability_decision_id,admitted_by_user_id,
     request_id,correlation_id,idempotency_key,admitted_at)
    VALUES ('jpar_wrong_hash','jpv_US_MEMBERSHIP_INITIAL_V1','US','MEMBERSHIP','INITIAL',1,repeat('b',64),
     'jprd_123456789012','tax-provider','tax-provider:us','pcrd_tax_123456789012',
     'psp-provider','psp-policy:us','pcrd_psp_123456789012','w06-reviewer-1',
     'req_wrong_hash','corr_wrong_hash','receipt-test-wrong-hash',now());
    RAISE EXCEPTION 'expected exact policy hash binding';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO jurisdiction_policy_admission_receipts
    (receipt_id,policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,
     policy_decision_id,tax_provider_id,tax_provider_reference,tax_capability_decision_id,
     psp_provider_id,psp_provider_reference,psp_capability_decision_id,admitted_by_user_id,
     request_id,correlation_id,idempotency_key,admitted_at)
    VALUES ('jpar_wrong_capability','jpv_US_MEMBERSHIP_INITIAL_V1','US','MEMBERSHIP','INITIAL',1,repeat('a',64),
     'jprd_123456789012','tax-provider','tax-provider:us','pcrd_tax_123456789012',
     'psp-provider','psp-policy:us','pcrd_psp_WRONG0000000000','w06-reviewer-1',
     'req_wrong_capability','corr_wrong_capability','receipt-test-wrong-capability',now());
    RAISE EXCEPTION 'expected exact PSP capability decision binding';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

INSERT INTO creator_merchant_associations
(association_id,creator_id,merchant_id,creator_identity_authority,creator_identity_ref,
 requested_by_user_id,status,version,created_at,updated_at)
VALUES ('cma_test_0001','creator-test-1','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','W08',
        'w08-creator-ref:test','w02-user-1','PENDING_REVIEW',1,now(),now());

DO $$
BEGIN
  BEGIN
    UPDATE creator_merchant_associations SET creator_id='creator-forged',version=2,updated_at=now()+interval '1 second'
      WHERE association_id='cma_test_0001';
    RAISE EXCEPTION 'expected immutable creator identity';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

UPDATE creator_merchant_associations
SET status='ACTIVE',review_decision_ref='w06-association-review:test',
    reviewed_by_user_id='w06-reviewer-1',effective_at=now(),
    version=2,updated_at=now()+interval '1 second'
WHERE association_id='cma_test_0001';

INSERT INTO merchant_market_admissions
(admission_id,creator_id,merchant_id,market_code,state,association_version,declaration_version,
 seller_establishment_country,seller_legal_form,seller_tax_residence_country,declared_by_user_id,
 declaration_submitted_at,version,created_at,updated_at)
VALUES ('mma_test_0001','creator-test-1','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','US','SELECTED',2,1,
        'US','LLC','US','w02-user-1',now(),1,now(),now());

-- A second immutable declaration version for the same creator/market starts
-- its own row-version counter at one; the unique key must use declaration_version.
INSERT INTO merchant_market_admissions
(admission_id,creator_id,merchant_id,market_code,state,association_version,declaration_version,
 seller_establishment_country,seller_legal_form,seller_tax_residence_country,declared_by_user_id,
 declaration_submitted_at,version,created_at,updated_at)
VALUES ('mma_test_0002','creator-test-1','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','US','SELECTED',2,2,
        'US','LLC','US','w02-user-1',now()+interval '1 second',1,now()+interval '1 second',now()+interval '1 second');

DO $$
BEGIN
  BEGIN
    INSERT INTO merchant_market_admissions
      (admission_id,creator_id,merchant_id,market_code,state,association_version,declaration_version,
       seller_establishment_country,seller_legal_form,seller_tax_residence_country,declared_by_user_id,
       declaration_submitted_at,version,created_at,updated_at)
    VALUES ('mma_invalid_association','creator-test-1','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','CA','SELECTED',99,1,
            'US','LLC','US','w02-user-1',now(),1,now(),now());
    RAISE EXCEPTION 'expected market declaration to require an exact existing creator/merchant association version';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
BEGIN
  BEGIN
    UPDATE merchant_market_admissions
    SET state='ACTIVE',seller_qualification_ref='mql_CCCCCCCCCCCCCCCCCCCCCCCCCC',
        legal_policy_ref='jpv_US_MEMBERSHIP_INITIAL_V1',tax_policy_version='1',
        tax_decision_ref='tax-decision:us:test',psp_route_ref='psp-policy:us',
        review_decision_ref='w06-market-review:test',effective_at=now(),
        version=2,updated_at=now()+interval '1 second'
    WHERE admission_id='mma_test_0001';
    RAISE EXCEPTION 'expected SELECTED market admission to require review state first';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

UPDATE merchant_market_admissions
SET state='REVIEW_REQUIRED',version=2,updated_at=now()+interval '1 second'
WHERE admission_id='mma_test_0001';

UPDATE merchant_market_admissions
SET state='ACTIVE',seller_qualification_ref='mql_CCCCCCCCCCCCCCCCCCCCCCCCCC',
    legal_policy_ref='jpv_US_MEMBERSHIP_INITIAL_V1',tax_policy_version='1',
    tax_decision_ref='tax-decision:us:test',psp_route_ref='psp-policy:us',
    review_decision_ref='w06-market-review:test',effective_at=now(),
    version=3,updated_at=now()+interval '2 seconds'
WHERE admission_id='mma_test_0001';

DO $$
BEGIN
  BEGIN
    UPDATE merchant_market_admissions SET seller_tax_residence_country='CA',version=4,updated_at=now()+interval '3 seconds'
      WHERE admission_id='mma_test_0001';
    RAISE EXCEPTION 'expected immutable creator tax-residence declaration';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE merchant_market_admissions SET seller_qualification_ref='mql_INVALID',version=4,updated_at=now()+interval '3 seconds'
      WHERE admission_id='mma_test_0001';
    RAISE EXCEPTION 'expected approved qualification and market match';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE jurisdiction_policy_admission_receipts SET idempotency_key='forged'
      WHERE receipt_id='jpar_us_initial_v1';
    RAISE EXCEPTION 'expected immutable jurisdiction policy admission receipt';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM jurisdiction_policy_admission_receipts WHERE receipt_id='jpar_us_initial_v1';
    RAISE EXCEPTION 'expected retained jurisdiction policy admission receipt';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE jurisdiction_policy_versions SET status='RETIRED'
      WHERE policy_id='jpv_US_MEMBERSHIP_INITIAL_V1';
    RAISE EXCEPTION 'expected immutable jurisdiction policy version';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM merchant_market_admissions WHERE admission_id='mma_test_0001';
    RAISE EXCEPTION 'expected retained market admission version';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM creator_merchant_associations WHERE association_id='cma_test_0001';
    RAISE EXCEPTION 'expected retained creator/merchant association';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
BEGIN
  BEGIN
    UPDATE merchant_profiles SET primary_store_id='str_ZZZZZZZZZZZZZZZZZZZZZZZZZZ',version=3,updated_at=now()+interval '2 seconds'
      WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';
    RAISE EXCEPTION 'expected primary-store ownership guard';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE merchant_stores SET merchant_id='mrc_ZZZZZZZZZZZZZZZZZZZZZZZZZZ',version=2,updated_at=now()+interval '2 seconds'
      WHERE store_id='str_BBBBBBBBBBBBBBBBBBBBBBBBBB';
    RAISE EXCEPTION 'expected immutable store ownership';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE merchant_profiles SET version=4,updated_at=now()+interval '3 seconds'
      WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';
    RAISE EXCEPTION 'expected exact version CAS guard';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE merchant_profiles SET status='CLOSED',version=3,updated_at=now()+interval '2 seconds'
      WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';
    UPDATE merchant_profiles SET status='ACTIVE',version=4,updated_at=now()+interval '3 seconds'
      WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';
    RAISE EXCEPTION 'expected terminal CLOSED merchant state';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO merchant_scopes
    (scope_id,merchant_id,staff_id,scope_type,resource_id,access_level,status,version,created_at,updated_at)
    VALUES ('msc_FFFFFFFFFFFFFFFFFFFFFFFFFF','mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','mst_DDDDDDDDDDDDDDDDDDDDDDDDDD',
      'SETTLEMENT_VIEW','merchant:mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA','WRITE','ACTIVE',1,now(),now());
    RAISE EXCEPTION 'expected settlement scope read-only check';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    DELETE FROM merchant_profiles WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';
    RAISE EXCEPTION 'expected retained merchant record';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- The active admission guard must bind one-off paid articles to the
-- PAID_ARTICLE policy and DIGITAL_GOODS seller qualification, not a recurring
-- subscription qualification. This checks the installed PG18 function body.
DO $$
DECLARE
  guard_source TEXT;
BEGIN
  SELECT pg_get_functiondef('public.w07_d104_merchant_seller_guard()'::regprocedure)
    INTO guard_source;
  IF position('PAID_ARTICLE' IN guard_source)=0 OR
     position('DIGITAL_GOODS' IN guard_source)=0 OR
     position('transaction_type=''INITIAL''' IN guard_source)=0 THEN
    RAISE EXCEPTION 'PAID_ARTICLE market admission guard is incomplete';
  END IF;
END $$;

-- Revocation remains possible after the merchant is restricted; it must not be
-- blocked by the active-merchant prerequisite used for new/active associations.
UPDATE merchant_market_admissions
SET state='SUSPENDED',version=4,updated_at=now()+interval '4 seconds'
WHERE admission_id='mma_test_0001';

UPDATE merchant_profiles
SET status='RESTRICTED',version=3,updated_at=now()+interval '2 seconds'
WHERE merchant_id='mrc_AAAAAAAAAAAAAAAAAAAAAAAAAA';

UPDATE creator_merchant_associations
SET status='REVOKED',version=3,updated_at=now()+interval '5 seconds'
WHERE association_id='cma_test_0001';

-- A retained market row can still move to a blocked terminal state after the
-- association version advances and is revoked; it cannot remain ACTIVE.
UPDATE merchant_market_admissions
SET state='UNSUPPORTED',version=5,updated_at=now()+interval '6 seconds'
WHERE admission_id='mma_test_0001';

ROLLBACK;

DO $$
DECLARE
  remaining INTEGER;
BEGIN
  SELECT (SELECT count(*) FROM merchant_profiles)
       + (SELECT count(*) FROM merchant_stores)
       + (SELECT count(*) FROM merchant_qualifications)
       + (SELECT count(*) FROM merchant_staff)
       + (SELECT count(*) FROM merchant_scopes)
       + (SELECT count(*) FROM creator_merchant_associations)
       + (SELECT count(*) FROM merchant_market_admissions)
       + (SELECT count(*) FROM jurisdiction_policy_versions)
       + (SELECT count(*) FROM jurisdiction_policy_admission_receipts)
    INTO remaining;
  IF remaining<>0 THEN RAISE EXCEPTION 'Merchant/Seller schema rehearsal left % fixture rows',remaining; END IF;
END $$;
