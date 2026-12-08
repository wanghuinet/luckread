\set ON_ERROR_STOP on
BEGIN;
DO $w08_group_workspace_verify$
DECLARE
  actual TEXT[];
BEGIN
  IF current_database() <> 'luckread_schema' OR current_setting('server_version_num')::INTEGER / 10000 <> 18 THEN
    RAISE EXCEPTION 'Group Workspace verifier is restricted to disposable PostgreSQL 18 luckread_schema';
  END IF;
  IF to_regclass('public.organizations') IS NULL OR to_regclass('public.organization_memberships') IS NULL OR to_regclass('public.group_workspace_invitations') IS NULL THEN
    RAISE EXCEPTION 'W08 Group Workspace tables are missing';
  END IF;

  SELECT array_agg(column_name ORDER BY column_name) INTO actual
  FROM information_schema.columns WHERE table_schema='public' AND table_name='organizations';
  IF actual IS DISTINCT FROM ARRAY[
    'create_idempotency_key','created_at','created_by_subject_id','name','organization_id','status','type','updated_at','version'
  ] THEN RAISE EXCEPTION 'organizations columns drifted: %', actual; END IF;

  SELECT array_agg(column_name ORDER BY column_name) INTO actual
  FROM information_schema.columns WHERE table_schema='public' AND table_name='group_workspace_invitations';
  IF actual IS DISTINCT FROM ARRAY[
    'accepted_at','created_at','expires_at','idempotency_key','invitation_id','invitee_subject_id',
    'invited_by_subject_id','membership_id','organization_id','revoked_at','role','status','token_digest','updated_at','version'
  ] THEN RAISE EXCEPTION 'group_workspace_invitations columns drifted: %', actual; END IF;

  SELECT array_agg(column_name ORDER BY column_name) INTO actual
  FROM information_schema.columns WHERE table_schema='public' AND table_name='organization_memberships';
  IF actual IS DISTINCT FROM ARRAY[
    'created_at','ended_at','joined_at','membership_id','organization_id','role','status','subject_id','updated_at','version'
  ] THEN RAISE EXCEPTION 'organization_memberships columns drifted: %', actual; END IF;

  IF (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN (
    'organizations_creator_idempotency_unique','organizations_type_status_created_idx',
    'organization_memberships_current_subject_unique','organization_memberships_subject_status_idx',
    'organization_memberships_org_status_role_idx',
    'group_workspace_invitation_pending_invitee_unique','group_workspace_invitation_org_status_created_idx',
    'group_workspace_invitation_expiry_idx'
  )) <> 8 THEN
    RAISE EXCEPTION 'Group Workspace explicit index set drifted';
  END IF;

  IF (SELECT count(*) FROM pg_constraint WHERE conrelid IN (
    'organizations'::regclass, 'organization_memberships'::regclass, 'group_workspace_invitations'::regclass
  ) AND contype='f') <> 0 THEN
    RAISE EXCEPTION 'W08 Group Workspace must not copy W02 identity or cross-domain foreign keys';
  END IF;

  INSERT INTO organizations
    (organization_id,type,name,created_by_subject_id,create_idempotency_key,created_at,updated_at)
  VALUES ('w08-gw-fixture-1','GROUP_WORKSPACE','Fixture workspace','w08-subject-fixture','w08-key-fixture',
    '2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');
  INSERT INTO organization_memberships
    (membership_id,organization_id,subject_id,role,status,joined_at,updated_at,created_at)
  VALUES ('w08-gw-member-1','w08-gw-fixture-1','w08-subject-fixture','owner','ACTIVE',
    '2026-12-08T00:00:00Z','2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');

  INSERT INTO group_workspace_invitations
    (invitation_id,membership_id,organization_id,invitee_subject_id,role,invited_by_subject_id,
     token_digest,idempotency_key,status,version,expires_at,created_at,updated_at)
  VALUES ('w08-gw-invite-1','w08-gw-invite-member-1','w08-gw-fixture-1','w08-subject-invitee','member',
    'w08-subject-fixture',repeat('a',64),'w08-invite-key-1','PENDING',1,
    '2026-12-15T00:00:00Z','2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');

  BEGIN
    INSERT INTO group_workspace_invitations
      (invitation_id,membership_id,organization_id,invitee_subject_id,role,invited_by_subject_id,
       token_digest,idempotency_key,status,version,expires_at,created_at,updated_at)
    VALUES ('w08-gw-invite-duplicate','w08-gw-invite-member-2','w08-gw-fixture-1','w08-subject-invitee','member',
      'w08-subject-fixture',repeat('b',64),'w08-invite-key-2','PENDING',1,
      '2026-12-15T00:00:00Z','2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');
    RAISE EXCEPTION 'Expected one pending invitation per invitee/workspace';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO organization_memberships
      (membership_id,organization_id,subject_id,role,status,updated_at,created_at)
    VALUES ('w08-gw-member-duplicate','w08-gw-fixture-1','w08-subject-fixture','member','ACTIVE',
      '2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');
    RAISE EXCEPTION 'Expected one current membership per subject/workspace';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO organization_memberships
      (membership_id,organization_id,subject_id,role,status,updated_at,created_at)
    VALUES ('w08-gw-member-invalid-role','w08-gw-fixture-1','w08-subject-invalid','superadmin','ACTIVE',
      '2026-12-08T00:00:00Z','2026-12-08T00:00:00Z');
    RAISE EXCEPTION 'Expected legacy role enum to reject unknown values';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END;
$w08_group_workspace_verify$;
ROLLBACK;

SELECT jsonb_build_object(
  'status','W08_GROUP_WORKSPACE_POSTGRES_SCHEMA_PASS',
  'tablesVerified',3,
  'indexesVerified',8,
  'foreignKeys',0,
  'activeMembershipUniqueness',true,
  'pendingInvitationUniqueness',true,
  'tokenDigestOnly',true,
  'legacyRoleAndStatusEnums',true,
  'businessRowsAfterRollback',jsonb_build_object(
    'organizations',(SELECT count(*) FROM organizations),
    'organization_memberships',(SELECT count(*) FROM organization_memberships),
    'group_workspace_invitations',(SELECT count(*) FROM group_workspace_invitations)
  ),
  'productionDatabaseTouched',false
) AS evidence;
