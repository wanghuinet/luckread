-- Durable, one-time authorization for restarting an unverified MFA enrollment.
-- Tokens are stored only as SHA-256 hashes. This table is not an audit receipt.
CREATE TABLE IF NOT EXISTS public.auth_mfa_pending_restart_grants (
  grant_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  factor_id TEXT NOT NULL,
  factor_fingerprint TEXT NOT NULL CHECK (factor_fingerprint ~ '^[0-9a-f]{64}$'),
  grant_hash TEXT NOT NULL UNIQUE CHECK (grant_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_mfa_pending_restart_grants_user
  ON public.auth_mfa_pending_restart_grants (user_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.auth_mfa_pending_restart_grants
  TO luckread_runtime;
