-- Durable, one-time authorization for restarting an unverified MFA enrollment.
-- Tokens are stored only as SHA-256 hashes. This table is not an audit receipt.
CREATE TABLE IF NOT EXISTS auth_mfa_pending_restart_grants (
  grant_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  factor_id TEXT NOT NULL,
  factor_fingerprint TEXT NOT NULL CHECK (length(factor_fingerprint) = 64),
  grant_hash TEXT NOT NULL UNIQUE CHECK (length(grant_hash) = 64),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_auth_mfa_pending_restart_grants_user_expiry
  ON auth_mfa_pending_restart_grants (user_id, expires_at);
