-- Durable, privacy-minimized account-level login spray budget.
-- account_key is a domain-separated HMAC pseudonym; raw email is never stored.
CREATE TABLE auth_login_account_spray_budgets (
  account_key TEXT PRIMARY KEY CHECK (account_key ~ '^hmac-sha256:k1:[0-9a-f]{64}$'),
  policy_version TEXT NOT NULL CHECK (policy_version = 'login-account-spray-2026-12-21.v1'),
  window_started_at TIMESTAMPTZ NOT NULL,
  failed_attempts INTEGER NOT NULL CHECK (failed_attempts >= 1 AND failed_attempts <= 1000000),
  challenge_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (challenge_until IS NULL OR challenge_until >= window_started_at)
);

CREATE INDEX auth_login_account_spray_budgets_updated_at_idx
  ON auth_login_account_spray_budgets (updated_at);

COMMENT ON TABLE auth_login_account_spray_budgets IS
  'Privacy-minimized W02 email/password login spray counters; HMAC account keys only; 30-day maximum retention.';
