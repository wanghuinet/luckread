-- W02 global registration budgets. Rows contain only fixed budget names,
-- policy version, counters and database-clock window timestamps; no user data.
CREATE TABLE auth_registration_global_budgets (
  budget_name TEXT PRIMARY KEY CHECK (budget_name IN ('minute', 'hour', 'day')),
  policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 128),
  window_seconds INTEGER NOT NULL CHECK (window_seconds IN (60, 3600, 86400)),
  window_started_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 1),
  max_requests INTEGER NOT NULL CHECK (max_requests >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
