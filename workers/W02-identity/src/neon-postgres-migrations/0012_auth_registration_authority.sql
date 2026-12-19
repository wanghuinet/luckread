-- W02 registration authority: additive schema only.
-- No Better Auth core tables are altered and no legacy W01 envelope is migrated.
CREATE TABLE auth_registration_operations (
  operation_id TEXT PRIMARY KEY,
  idempotency_scope TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (state IN ('IN_PROGRESS', 'IDENTITY_CREATED', 'COMPLETED', 'FAILED')),
  lease_generation BIGINT NOT NULL DEFAULT 1 CHECK (lease_generation > 0),
  lease_token UUID NOT NULL,
  lease_expires_at TIMESTAMPTZ NOT NULL,
  identity_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  response_status SMALLINT,
  response_body JSONB,
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL,
  UNIQUE (idempotency_scope, endpoint, idempotency_key),
  CHECK (
    (state = 'COMPLETED' AND response_status IS NOT NULL AND response_body IS NOT NULL)
    OR state <> 'COMPLETED'
  ),
  CHECK (
    (state IN ('IDENTITY_CREATED', 'COMPLETED') AND identity_id IS NOT NULL)
    OR state NOT IN ('IDENTITY_CREATED', 'COMPLETED')
  )
);

CREATE INDEX auth_registration_operations_lease_idx
  ON auth_registration_operations (lease_expires_at)
  WHERE state IN ('IN_PROGRESS', 'IDENTITY_CREATED');

CREATE INDEX auth_registration_operations_expiry_idx
  ON auth_registration_operations (expires_at);

CREATE TABLE auth_registration_projection_outbox (
  event_id UUID PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES auth_registration_operations(operation_id) ON DELETE RESTRICT,
  identity_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type = 'IDENTITY_PROFILE_PROJECTION_REQUESTED'),
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'LEASED', 'DELIVERED', 'DEAD')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,
  last_error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  delivered_at TIMESTAMPTZ,
  UNIQUE (operation_id, event_type),
  CHECK (
    (status = 'LEASED' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR status <> 'LEASED'
  ),
  CHECK ((status = 'DELIVERED') = (delivered_at IS NOT NULL))
);

CREATE INDEX auth_registration_projection_outbox_claim_idx
  ON auth_registration_projection_outbox (available_at, created_at)
  WHERE status IN ('PENDING', 'LEASED');
