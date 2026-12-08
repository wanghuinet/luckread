-- W08-owned Group Workspace invitation lifecycle. Raw tokens are never persisted.
-- This migration file does not authorize production execution.
BEGIN;
CREATE TABLE group_workspace_invitations (
 invitation_id TEXT PRIMARY KEY NOT NULL,
 membership_id TEXT NOT NULL UNIQUE,
 organization_id TEXT NOT NULL,
 invitee_subject_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK (role IN ('admin','member')),
 invited_by_subject_id TEXT NOT NULL,
 token_digest CHAR(64) NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
 idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 256),
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REVOKED','EXPIRED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
 expires_at TIMESTAMPTZ NOT NULL,
 accepted_at TIMESTAMPTZ,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL,
 CONSTRAINT group_workspace_invitation_expiry_after_creation CHECK (expires_at > created_at),
 CONSTRAINT group_workspace_invitation_terminal_timestamps CHECK (
  (status='ACCEPTED' AND accepted_at IS NOT NULL AND revoked_at IS NULL) OR
  (status='REVOKED' AND revoked_at IS NOT NULL AND accepted_at IS NULL) OR
  (status IN ('PENDING','EXPIRED') AND accepted_at IS NULL AND revoked_at IS NULL)
 ),
 CONSTRAINT group_workspace_invitation_idempotency_unique UNIQUE (organization_id,invited_by_subject_id,idempotency_key)
);
CREATE UNIQUE INDEX group_workspace_invitation_pending_invitee_unique
 ON group_workspace_invitations (organization_id,invitee_subject_id) WHERE status='PENDING';
CREATE INDEX group_workspace_invitation_org_status_created_idx
 ON group_workspace_invitations (organization_id,status,created_at DESC);
CREATE INDEX group_workspace_invitation_expiry_idx
 ON group_workspace_invitations (expires_at,invitation_id) WHERE status='PENDING';
COMMIT;
