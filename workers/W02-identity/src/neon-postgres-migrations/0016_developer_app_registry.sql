-- W02-owned DeveloperApp identity/master metadata in D1-01 / Neon luckread.
-- Organization IDs are opaque references; W08 remains the authorization authority.
CREATE TABLE developer_apps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_subject_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  developer_organization_id TEXT NOT NULL CHECK (length(developer_organization_id) BETWEEN 1 AND 128),
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,46}[a-z0-9])?$'),
  display_name TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 80),
  app_type TEXT NOT NULL CHECK (app_type IN ('MINI_APP', 'GAME')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','PUBLISHED','ARCHIVED')),
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (developer_organization_id, slug)
);
CREATE INDEX developer_apps_owner_updated_idx ON developer_apps (developer_subject_id, updated_at DESC, id);
CREATE INDEX developer_apps_organization_updated_idx ON developer_apps (developer_organization_id, updated_at DESC, id);
