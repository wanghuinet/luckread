-- W02 owns username redirect eligibility alongside the canonical username lease.
-- W03's published-content decision is captured at rename time by the W01 adapter.
ALTER TABLE auth_username_change_state
  ADD COLUMN redirect_eligible INTEGER NOT NULL DEFAULT 0
  CHECK (redirect_eligible IN (0, 1));
