-- W02 durable schedule and fenced claims for unverified registration lifecycle actions.
-- Stores opaque Better Auth user IDs and action metadata only; never email or tokens.
-- No action is dispatched by this migration. Production reminders/deletion remain feature-gated.
CREATE TABLE public.auth_unverified_registration_lifecycle_actions (
  action_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT CHECK (user_id IS NULL OR length(user_id) BETWEEN 1 AND 128),
  action_kind TEXT NOT NULL CHECK (action_kind IN ('REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D', 'EXPIRE_30D')),
  status TEXT NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'CLAIMED', 'COMPLETED', 'CANCELLED', 'DEAD')),
  due_at TIMESTAMPTZ NOT NULL,
  next_attempt_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 12),
  claim_generation BIGINT NOT NULL DEFAULT 0 CHECK (claim_generation >= 0),
  claim_token UUID,
  lease_expires_at TIMESTAMPTZ,
  last_error_code TEXT CHECK (last_error_code IS NULL OR last_error_code ~ '^[A-Z0-9_.-]{1,80}$'),
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  dead_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (user_id, action_kind),
  FOREIGN KEY (user_id) REFERENCES public."user" (id) ON DELETE SET NULL,
  CHECK ((status = 'CLAIMED' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL) OR (status <> 'CLAIMED' AND claim_token IS NULL AND lease_expires_at IS NULL)),
  CHECK ((status = 'COMPLETED') = (completed_at IS NOT NULL)),
  CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL)),
  CHECK ((status = 'DEAD') = (dead_at IS NOT NULL))
);
CREATE INDEX auth_unverified_registration_lifecycle_due_idx
  ON public.auth_unverified_registration_lifecycle_actions (next_attempt_at, due_at, action_id)
  WHERE status IN ('SCHEDULED', 'CLAIMED');
CREATE INDEX auth_unverified_registration_lifecycle_user_idx
  ON public.auth_unverified_registration_lifecycle_actions (user_id, status);
COMMENT ON TABLE public.auth_unverified_registration_lifecycle_actions IS
  'W02-owned durable reminder/expiry schedule and fenced claim state. Opaque user IDs only; dispatch and deletion remain separately gated.';
GRANT SELECT, INSERT, UPDATE ON TABLE public.auth_unverified_registration_lifecycle_actions TO luckread_runtime;
REVOKE DELETE ON TABLE public.auth_unverified_registration_lifecycle_actions FROM luckread_runtime;

-- Lifecycle scheduling may inspect only the canonical identity fields needed to
-- establish pending/unverified eligibility and derive due_at from immutable created_at.
-- Do not grant table-wide SELECT on Better Auth's user table.
GRANT SELECT (id, email, created_at, account_state, email_verified)
  ON TABLE public."user" TO luckread_runtime;
