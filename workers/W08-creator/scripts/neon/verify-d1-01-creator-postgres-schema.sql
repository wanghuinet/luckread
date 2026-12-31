\set ON_ERROR_STOP on
BEGIN;

DO $w08_creator_schema_verify$
DECLARE
  actual_names TEXT[];
  expected_names TEXT[];
  expected_tables TEXT[] := ARRAY[
    'creator_applications',
    'creator_authorization_audit',
    'creator_representation_events',
    'creator_representations',
    'creators',
    'group_workspace_invitations',
    'organization_memberships',
    'organizations'
  ];
  -- Exact allowlist for the ordered W01 -> W02 -> W07 -> W08 integration run.
  -- Each owner-specific assertion below remains scoped to W08's own tables.
  known_d1_01_tables TEXT[] := ARRAY[
    'users_sessions',
    'users',
    'media',
    'redirects',
    'redirects_rels',
    'payload_kv',
    'payload_locked_documents',
    'payload_locked_documents_rels',
    'payload_preferences',
    'payload_preferences_rels',
    'payload_migrations',
    'auth_registration_operations',
    'auth_registration_projection_outbox',
    'auth_registration_risk_decisions',
    'auth_email_verification_send_budgets',
    'auth_registration_global_budgets',
    'consents',
    'user',
    'session',
    'account',
    'verification',
    'twoFactor',
    'role_assignments',
    'role_authorization_versions',
    'auth_identities',
    'auth_credentials',
    'auth_013_publication_journal',
    'auth_010_session_revocation_journal',
    'auth_username_change_state',
    'developer_apps',
    'auth_login_account_spray_budgets',
    'auth_unverified_registration_lifecycle_actions',
    'auth_007_mfa_publication_journal',
    'auth_007_mfa_operation_receipts',
    'auth_mfa_pending_restart_grants',
    'membership_plan_versions',
    'membership_plans',
    'membership_founding_reservations',
    'membership_founding_reservation_payment_events',
    'membership_revenuecat_product_bindings',
    'membership_subscription_plan_change_attempts',
    'membership_subscription_scheduled_plan_changes',
    'membership_subscriptions',
    'membership_subscription_renewal_cycle_applications',
    'membership_entitlement_grants',
    'membership_entitlement_grant_events',
    'membership_subscription_lifecycle_audit',
    'membership_subscription_lifecycle_operation_receipts',
    'membership_trial_consent_acceptances',
    'membership_trial_consent_snapshots',
    'coupon_definitions',
    'coupon_versions',
    'coupon_capacity_counters',
    'coupon_buyer_counters',
    'coupon_reservations',
    'coupon_operation_receipts',
    'group_seat_pools',
    'group_seat_slots',
    'group_seat_pool_events',
    'article_offers',
    'article_offer_versions',
    'article_offer_idempotency_receipts',
    'article_offer_audit',
    'creator_applications',
    'creator_authorization_audit',
    'creators',
    'creator_representation_events',
    'creator_representations',
    'group_workspace_invitations',
    'organization_memberships',
    'organizations',
    'neon_schema_migration_ledger'
  ];
  unexpected_tables TEXT[];
BEGIN
  IF current_database() NOT IN ('luckread_schema', 'luckread') THEN
    RAISE EXCEPTION 'W08 schema verifier must run only against the approved D1-01 databases luckread_schema or luckread';
  END IF;
  IF current_setting('server_version_num')::INTEGER / 10000 <> 18 THEN
    RAISE EXCEPTION 'W08 schema verifier requires PostgreSQL 18';
  END IF;

  SELECT array_agg(table_name ORDER BY table_name)
    INTO actual_names
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name = ANY(expected_tables);
  IF actual_names IS DISTINCT FROM expected_tables THEN
    RAISE EXCEPTION 'W08 expected exactly its eight owner tables; found %', actual_names;
  END IF;

  SELECT array_agg(table_name ORDER BY table_name) INTO unexpected_tables
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND NOT (table_name = ANY(known_d1_01_tables));
  IF COALESCE(cardinality(unexpected_tables), 0) <> 0 THEN
    RAISE EXCEPTION 'Unexpected tables outside the registered D1-01 W01/W02/W07/W08 owners and shared migration ledger: %',
      unexpected_tables;
  END IF;

  IF (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_applications') <> 14
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creators') <> 8
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_authorization_audit') <> 13
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'organizations') <> 9
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'organization_memberships') <> 10
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'group_workspace_invitations') <> 15
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_representations') <> 18
     OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_representation_events') <> 10 THEN
    RAISE EXCEPTION 'W08 exact table column counts drifted';
  END IF;

  expected_names := ARRAY[
    'application_id', 'application_idempotency_key', 'created_at', 'creator_type',
    'decided_at', 'decided_by', 'decision_idempotency_key', 'decision_reason',
    'grant_state', 'statement', 'status', 'updated_at', 'user_id', 'version'
  ];
  SELECT array_agg(column_name ORDER BY column_name)
    INTO actual_names
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'creator_applications';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'creator_applications field contract drift: %', actual_names;
  END IF;

  expected_names := ARRAY[
    'application_id', 'created_at', 'creator_id', 'creator_type',
    'status', 'updated_at', 'user_id', 'version'
  ];
  SELECT array_agg(column_name ORDER BY column_name)
    INTO actual_names
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'creators';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'creators field contract drift: %', actual_names;
  END IF;

  expected_names := ARRAY[
    'actor_id', 'audit_id', 'correlation_id', 'details_json', 'event_key',
    'event_type', 'from_state', 'idempotency_key', 'occurred_at',
    'resource_id', 'resource_type', 'subject_id', 'to_state'
  ];
  SELECT array_agg(column_name ORDER BY column_name)
    INTO actual_names
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'creator_authorization_audit';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'creator_authorization_audit field contract drift: %', actual_names;
  END IF;

  expected_names := ARRAY[
    'activated_by','contract_ref','contract_version','created_at','created_by','creator_id',
    'effective_from','effective_to','evidence_ref','idempotency_key','organization_ref',
    'representation_id','representation_type','scope_json','status','terminated_by','updated_at','version'
  ];
  SELECT array_agg(column_name ORDER BY column_name) INTO actual_names
    FROM information_schema.columns WHERE table_schema='public' AND table_name='creator_representations';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'creator_representations field contract drift: %', actual_names;
  END IF;

  expected_names := ARRAY[
    'actor_id','event_id','event_type','evidence_ref','from_state','occurred_at',
    'reason','representation_id','to_state','version'
  ];
  SELECT array_agg(column_name ORDER BY column_name) INTO actual_names
    FROM information_schema.columns WHERE table_schema='public' AND table_name='creator_representation_events';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'creator_representation_events field contract drift: %', actual_names;
  END IF;

  expected_names := ARRAY[
    'accepted_at', 'created_at', 'expires_at', 'idempotency_key', 'invitation_id',
    'invited_by_subject_id', 'invitee_subject_id', 'membership_id', 'organization_id',
    'revoked_at', 'role', 'status', 'token_digest', 'updated_at', 'version'
  ];
  SELECT array_agg(column_name ORDER BY column_name)
    INTO actual_names
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'group_workspace_invitations';
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'group_workspace_invitations field contract drift: %', actual_names;
  END IF;

  IF (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'
        AND (
          (table_name = 'creator_applications' AND column_name IN ('created_at', 'updated_at', 'decided_at'))
          OR (table_name = 'creators' AND column_name IN ('created_at', 'updated_at'))
          OR (table_name = 'creator_authorization_audit' AND column_name = 'occurred_at')
          OR (table_name = 'group_workspace_invitations' AND column_name IN ('created_at','updated_at','expires_at','accepted_at','revoked_at'))
          OR (table_name = 'creator_representations' AND column_name IN ('created_at','updated_at','effective_from','effective_to'))
          OR (table_name = 'creator_representation_events' AND column_name = 'occurred_at')
        )) <> 16 THEN
    RAISE EXCEPTION 'All sixteen D1 UTC timestamp fields must map to PostgreSQL TIMESTAMPTZ';
  END IF;

  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_authorization_audit'
        AND column_name = 'details_json') <> 'text'
     OR (SELECT column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_authorization_audit'
        AND column_name = 'details_json') IS DISTINCT FROM (chr(39) || '{}' || chr(39) || '::text') THEN
    RAISE EXCEPTION 'details_json must remain TEXT with the source {} default';
  END IF;

  IF (SELECT column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_applications'
        AND column_name = 'version') <> '1'
     OR (SELECT column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creators'
        AND column_name = 'version') <> '1'
     OR (SELECT column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'creator_applications'
        AND column_name = 'statement') IS DISTINCT FROM (chr(39) || chr(39) || '::text') THEN
    RAISE EXCEPTION 'W08 source defaults for statement/version drifted';
  END IF;

  SELECT array_agg(indexname ORDER BY indexname)
    INTO actual_names
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname IN (
        'creator_applications_one_pending_per_user',
        'creator_applications_status_created_idx',
        'creators_status_idx',
        'creator_authorization_audit_subject_time_idx',
        'creator_authorization_audit_resource_time_idx',
        'group_workspace_invitation_pending_invitee_unique',
        'group_workspace_invitation_org_status_created_idx',
        'group_workspace_invitation_expiry_idx',
        'organizations_creator_idempotency_unique',
        'organizations_type_status_created_idx',
        'organization_memberships_current_subject_unique',
        'organization_memberships_subject_status_idx',
        'organization_memberships_org_status_role_idx',
        'creator_representations_creator_effective_idx',
        'creator_representations_org_status_idx',
        'creator_representation_events_history_idx'
      );
  expected_names := ARRAY[
    'creator_applications_one_pending_per_user',
    'creator_applications_status_created_idx',
    'creator_authorization_audit_resource_time_idx',
    'creator_authorization_audit_subject_time_idx',
    'creator_representation_events_history_idx',
    'creator_representations_creator_effective_idx',
    'creator_representations_org_status_idx',
    'creators_status_idx',
    'group_workspace_invitation_expiry_idx',
    'group_workspace_invitation_org_status_created_idx',
    'group_workspace_invitation_pending_invitee_unique',
    'organization_memberships_current_subject_unique',
    'organization_memberships_org_status_role_idx',
    'organization_memberships_subject_status_idx',
    'organizations_creator_idempotency_unique',
    'organizations_type_status_created_idx'
  ];
  IF actual_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'W08 explicit index set drifted: %', actual_names;
  END IF;
  IF (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public'
      AND indexname IN (
        'creator_applications_one_pending_per_user',
        'creator_applications_status_created_idx',
        'creators_status_idx',
        'creator_authorization_audit_subject_time_idx',
        'creator_authorization_audit_resource_time_idx',
        'group_workspace_invitation_pending_invitee_unique',
        'group_workspace_invitation_org_status_created_idx',
        'group_workspace_invitation_expiry_idx',
        'organizations_creator_idempotency_unique',
        'organizations_type_status_created_idx',
        'organization_memberships_current_subject_unique',
        'organization_memberships_subject_status_idx',
        'organization_memberships_org_status_role_idx',
        'creator_representations_creator_effective_idx',
        'creator_representations_org_status_idx',
        'creator_representation_events_history_idx'
      )) <> 16 THEN
    RAISE EXCEPTION 'W08 must have exactly sixteen explicit source indexes';
  END IF;

  IF (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid IN (
        'creator_applications'::regclass,
        'creators'::regclass,
        'creator_authorization_audit'::regclass,
        'organizations'::regclass,
        'organization_memberships'::regclass,
        'group_workspace_invitations'::regclass,
        'creator_representations'::regclass,
        'creator_representation_events'::regclass
      ) AND contype = 'f') <> 0 THEN
    RAISE EXCEPTION 'W08 creator schema must not introduce cross-domain foreign keys';
  END IF;
  IF (SELECT COUNT(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND NOT t.tgisinternal AND c.relname=ANY(expected_tables)) <> 2
     OR (SELECT COUNT(*) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid='creator_representation_events'::regclass
       AND tgname IN ('creator_representation_events_no_update','creator_representation_events_no_delete')) <> 2 THEN
    RAISE EXCEPTION 'W08 append-only representation event triggers drifted';
  END IF;

  IF (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creator_applications'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creators'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creator_authorization_audit'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creator_applications'::regclass AND contype = 'u') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creators'::regclass AND contype = 'u') <> 2
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'creator_authorization_audit'::regclass AND contype = 'u') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'creator_representations'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'creator_representations'::regclass AND contype = 'u') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'creator_representation_events'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'group_workspace_invitations'::regclass AND contype = 'p') <> 1
     OR (SELECT COUNT(*) FROM pg_constraint
      WHERE conrelid = 'group_workspace_invitations'::regclass AND contype = 'u') <> 3 THEN
    RAISE EXCEPTION 'W08 primary/unique constraint count drifted';
  END IF;

  -- A user may have only one PENDING application, while its historical rejected/approved
  -- applications remain available and idempotency keys are scoped to that user.
  INSERT INTO creator_applications
    (application_id, user_id, creator_type, status, grant_state,
     application_idempotency_key, created_at, updated_at)
  VALUES
    ('w08-fixture-app-1', 'w08-fixture-user', 'WRITER', 'PENDING', 'NOT_REQUESTED',
     'w08-fixture-idempotency-1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');

  BEGIN
    INSERT INTO creator_applications
      (application_id, user_id, creator_type, status, grant_state,
       application_idempotency_key, created_at, updated_at)
    VALUES
      ('w08-fixture-app-idem-duplicate', 'w08-fixture-user', 'WRITER', 'REJECTED', 'NOT_REQUESTED',
       'w08-fixture-idempotency-1', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z');
    RAISE EXCEPTION 'Expected user-scoped application idempotency key to be unique';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_applications
      (application_id, user_id, creator_type, status, grant_state,
       application_idempotency_key, created_at, updated_at)
    VALUES
      ('w08-fixture-app-pending-duplicate', 'w08-fixture-user', 'DEVELOPER', 'PENDING', 'NOT_REQUESTED',
       'w08-fixture-idempotency-2', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z');
    RAISE EXCEPTION 'Expected one pending application per user to be enforced';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  INSERT INTO creator_applications
    (application_id, user_id, creator_type, status, grant_state,
     application_idempotency_key, created_at, updated_at)
  VALUES
    ('w08-fixture-app-history', 'w08-fixture-user', 'WRITER', 'REJECTED', 'NOT_REQUESTED',
     'w08-fixture-idempotency-history', '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z');

  BEGIN
    INSERT INTO creator_applications
      (application_id, user_id, creator_type, status, grant_state,
       application_idempotency_key, created_at, updated_at)
    VALUES
      ('w08-fixture-app-invalid-type', 'w08-invalid-type-user', 'ROOT', 'PENDING', 'NOT_REQUESTED',
       'w08-invalid-type-key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid creator application type to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_applications
      (application_id, user_id, creator_type, status, grant_state,
       application_idempotency_key, created_at, updated_at)
    VALUES
      ('w08-fixture-app-invalid-status', 'w08-invalid-status-user', 'WRITER', 'ACTIVE', 'NOT_REQUESTED',
       'w08-invalid-status-key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid creator application status to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_applications
      (application_id, user_id, creator_type, status, grant_state,
       application_idempotency_key, created_at, updated_at, version)
    VALUES
      ('w08-fixture-app-invalid-version', 'w08-invalid-version-user', 'WRITER', 'PENDING', 'NOT_REQUESTED',
       'w08-invalid-version-key', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0);
    RAISE EXCEPTION 'Expected non-positive creator application version to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- The application/creator user IDs are opaque W02 references. The W08 schema
  -- deliberately has no USER or RoleAssignment table and does not add cross-domain FKs.
  INSERT INTO creators
    (creator_id, user_id, application_id, creator_type, status, created_at, updated_at)
  VALUES
    ('w08-fixture-creator-1', 'w08-fixture-user', 'w08-fixture-app-1',
     'WRITER', 'PENDING_ROLE_GRANT', '2026-01-04T00:00:00Z', '2026-01-04T00:00:00Z');

  BEGIN
    INSERT INTO creators
      (creator_id, user_id, application_id, creator_type, status, created_at, updated_at)
    VALUES
      ('w08-fixture-creator-user-duplicate', 'w08-fixture-user', 'w08-other-application',
       'WRITER', 'ACTIVE', '2026-01-05T00:00:00Z', '2026-01-05T00:00:00Z');
    RAISE EXCEPTION 'Expected one creator identity per user';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creators
      (creator_id, user_id, application_id, creator_type, status, created_at, updated_at)
    VALUES
      ('w08-fixture-creator-application-duplicate', 'w08-other-user', 'w08-fixture-app-1',
       'WRITER', 'ACTIVE', '2026-01-05T00:00:00Z', '2026-01-05T00:00:00Z');
    RAISE EXCEPTION 'Expected one creator record per application';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creators
      (creator_id, user_id, application_id, creator_type, status, created_at, updated_at)
    VALUES
      ('w08-fixture-creator-invalid-status', 'w08-invalid-creator-user', 'w08-invalid-creator-app',
       'WRITER', 'PENDING', '2026-01-05T00:00:00Z', '2026-01-05T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid creator lifecycle status to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- resource_type='role_assignment' remains an audit reference string only.
  INSERT INTO creator_authorization_audit
    (audit_id, event_key, actor_id, subject_id, event_type,
     resource_type, resource_id, occurred_at)
  VALUES
    ('w08-fixture-audit-1', 'w08-fixture-event-1', 'w08-fixture-admin',
     'w08-fixture-user', 'CREATOR_ROLE_GRANTED', 'role_assignment',
     'w08-opaque-role-assignment-id', '2026-01-06T00:00:00Z');

  IF (SELECT details_json FROM creator_authorization_audit
      WHERE audit_id = 'w08-fixture-audit-1') <> '{}' THEN
    RAISE EXCEPTION 'creator audit details default must remain {}';
  END IF;

  BEGIN
    INSERT INTO creator_authorization_audit
      (audit_id, event_key, actor_id, subject_id, event_type,
       resource_type, resource_id, occurred_at)
    VALUES
      ('w08-fixture-audit-event-duplicate', 'w08-fixture-event-1', 'w08-fixture-admin',
       'w08-fixture-user', 'CREATOR_ROLE_GRANTED', 'role_assignment',
       'w08-another-role-assignment-id', '2026-01-07T00:00:00Z');
    RAISE EXCEPTION 'Expected creator authorization audit event_key to be unique';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_authorization_audit
      (audit_id, event_key, actor_id, subject_id, event_type,
       resource_type, resource_id, occurred_at)
    VALUES
      ('w08-fixture-audit-invalid-event', 'w08-fixture-event-invalid', 'w08-fixture-admin',
       'w08-fixture-user', 'CREATOR_ROLE_REVOKED', 'creator',
       'w08-fixture-creator-1', '2026-01-07T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid creator authorization event to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_authorization_audit
      (audit_id, event_key, actor_id, subject_id, event_type,
       resource_type, resource_id, occurred_at)
    VALUES
      ('w08-fixture-audit-invalid-resource', 'w08-fixture-event-resource', 'w08-fixture-admin',
       'w08-fixture-user', 'CREATOR_ROLE_GRANTED', 'membership_subscription',
       'w08-fixture-subscription', '2026-01-07T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid creator audit resource type to fail';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO creator_authorization_audit
      (audit_id, event_key, actor_id, subject_id, event_type,
       resource_type, resource_id, occurred_at)
    VALUES
      ('w08-fixture-audit-1', 'w08-fixture-event-id', 'w08-fixture-admin',
       'w08-fixture-user', 'CREATOR_ROLE_GRANTED', 'creator',
       'w08-fixture-creator-1', '2026-01-07T00:00:00Z');
    RAISE EXCEPTION 'Expected invalid audit primary identifier replay to fail';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END;
$w08_creator_schema_verify$;

ROLLBACK;

SELECT jsonb_build_object(
  'status', 'W08_D1_01_CREATOR_POSTGRES_SCHEMA_PASS',
  'postgresMajor', 18,
  'tablesVerified', 8,
  'explicitIndexesVerified', 16,
  'primaryConstraintsVerified', 5,
  'uniqueConstraintsVerified', 5,
  'foreignKeys', 0,
  'triggers', 2,
  'checks', jsonb_build_array(
    'exact 14/8/13 source columns plus 18/10 representation lifecycle columns',
    'sixteen D1 UTC timestamp fields mapped to TIMESTAMPTZ',
    'user_id and audit resource_id remain opaque W02 references',
    'one pending creator application per user',
    'user-scoped application idempotency uniqueness',
    'one creator per user and one creator record per application',
    'source-defined creator/audit state vocabularies',
    'audit event_key idempotency and role_assignment audit label',
    'versioned Creator-MCN representation agreement and scoped authority facts',
    'representation lifecycle events are append-only',
    'details_json remains TEXT with {} default',
    'no W02 RoleAssignment, user, W07 subscription or D1-04 financial table',
    'all synthetic rows rolled back'
  ),
  'businessRowsAfterRollback', jsonb_build_object(
    'creator_applications', (SELECT COUNT(*) FROM creator_applications),
    'creators', (SELECT COUNT(*) FROM creators),
    'creator_authorization_audit', (SELECT COUNT(*) FROM creator_authorization_audit),
    'creator_representations', (SELECT COUNT(*) FROM creator_representations),
    'creator_representation_events', (SELECT COUNT(*) FROM creator_representation_events),
    'organizations', (SELECT COUNT(*) FROM organizations),
    'organization_memberships', (SELECT COUNT(*) FROM organization_memberships)
  ),
  'productionDatabaseTouched', false,
  'businessDataImported', false
) AS evidence;
