-- W08-owned GROUP_WORKSPACE persistence.
-- Neon PostgreSQL only. No production application is authorized by this migration file.
-- W02 identity and W09 canonical audit remain separate authorities.

BEGIN;

CREATE TABLE organizations (
  organization_id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DELETED')),
  created_by_subject_id TEXT NOT NULL,
  create_idempotency_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT organizations_creator_idempotency_unique
    UNIQUE (created_by_subject_id, create_idempotency_key)
);

CREATE INDEX organizations_type_status_created_idx
  ON organizations (type, status, created_at DESC);

CREATE TABLE organization_memberships (
  membership_id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'owner', 'admin', 'manager', 'editor', 'analyst', 'billing', 'member'
  )),
  status TEXT NOT NULL CHECK (status IN (
    'INVITED', 'JOINED', 'ACTIVE', 'SUSPENDED', 'LEFT', 'REMOVED'
  )),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  joined_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX organization_memberships_current_subject_unique
  ON organization_memberships (organization_id, subject_id)
  WHERE status IN ('INVITED', 'JOINED', 'ACTIVE', 'SUSPENDED');

CREATE INDEX organization_memberships_subject_status_idx
  ON organization_memberships (subject_id, status, organization_id);

CREATE INDEX organization_memberships_org_status_role_idx
  ON organization_memberships (organization_id, status, role, created_at);

COMMIT;
