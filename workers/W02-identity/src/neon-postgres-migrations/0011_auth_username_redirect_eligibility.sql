-- GENERATED FILE
-- Source authority: workers/W02-identity/migrations/0013_auth_username_redirect_eligibility.sql
-- Contract: docs/architecture/AUTH-USERNAME-REDIRECT-W02-CONTRACT.md
-- Additive only; legacy rows default to no redirect until explicitly reconciled.
ALTER TABLE auth_username_change_state
  ADD COLUMN redirect_eligible BOOLEAN NOT NULL DEFAULT FALSE;
