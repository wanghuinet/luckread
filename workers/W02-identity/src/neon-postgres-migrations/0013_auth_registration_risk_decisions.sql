-- W02-owned append-only risk decision evidence for the existing registration operation.
-- This adds no database, worker, queue, binding, or second registration coordinator.
CREATE TABLE auth_registration_risk_decisions (
  decision_id UUID PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES auth_registration_operations(operation_id) ON DELETE RESTRICT,
  lease_generation BIGINT NOT NULL CHECK (lease_generation > 0),
  policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 128),
  outcome TEXT NOT NULL CHECK (outcome IN ('ALLOW', 'DENY', 'INDETERMINATE')),
  reason_codes JSONB NOT NULL CHECK (
    CASE WHEN jsonb_typeof(reason_codes) = 'array'
      THEN jsonb_array_length(reason_codes) BETWEEN 1 AND 8
      ELSE FALSE
    END
  ),
  decided_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (operation_id, lease_generation),
  CHECK (expires_at > decided_at)
);

CREATE INDEX auth_registration_risk_decisions_operation_idx
  ON auth_registration_risk_decisions (operation_id, decided_at DESC);

CREATE INDEX auth_registration_risk_decisions_expiry_idx
  ON auth_registration_risk_decisions (expires_at);
