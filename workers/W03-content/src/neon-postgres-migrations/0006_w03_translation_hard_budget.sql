-- Migration: d1-02-w03-translation-hard-budget-v1
-- Owner: W03. Additive budget and idempotency accounting; no business content is stored.
BEGIN;

CREATE TABLE content_translation_budget_policy (
  policy_key TEXT PRIMARY KEY NOT NULL CHECK (policy_key = 'workers-ai-m2m100.v1'),
  global_daily_calls INTEGER NOT NULL CHECK (global_daily_calls BETWEEN 1 AND 1000),
  user_daily_calls INTEGER NOT NULL CHECK (user_daily_calls BETWEEN 1 AND 50),
  global_concurrency INTEGER NOT NULL CHECK (global_concurrency BETWEEN 1 AND 2),
  user_concurrency INTEGER NOT NULL CHECK (user_concurrency = 1),
  max_calls_per_request INTEGER NOT NULL CHECK (max_calls_per_request BETWEEN 1 AND 42),
  lease_seconds INTEGER NOT NULL CHECK (lease_seconds BETWEEN 1200 AND 3600),
  updated_at TIMESTAMPTZ NOT NULL
);

INSERT INTO content_translation_budget_policy (
  policy_key, global_daily_calls, user_daily_calls, global_concurrency,
  user_concurrency, max_calls_per_request, lease_seconds, updated_at
) VALUES (
  'workers-ai-m2m100.v1', 1000, 50, 2, 1, 42, 3600, now()
);

CREATE TABLE content_translation_budget_daily_usage (
  usage_day DATE NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('GLOBAL', 'USER')),
  scope_id TEXT NOT NULL,
  used_calls INTEGER NOT NULL DEFAULT 0 CHECK (used_calls >= 0),
  reserved_calls INTEGER NOT NULL DEFAULT 0 CHECK (reserved_calls >= 0),
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (usage_day, scope_type, scope_id),
  CHECK ((scope_type = 'GLOBAL' AND scope_id = 'global') OR
         (scope_type = 'USER' AND scope_id <> 'global'))
);

CREATE TABLE content_translation_budget_requests (
  request_id UUID PRIMARY KEY NOT NULL,
  principal_user_id TEXT NOT NULL,
  idempotency_key_hash CHAR(64) NOT NULL CHECK (idempotency_key_hash ~ '^[0-9a-f]{64}$'),
  request_fingerprint CHAR(64) NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  usage_day DATE NOT NULL,
  reserved_calls INTEGER NOT NULL CHECK (reserved_calls BETWEEN 1 AND 100),
  started_calls INTEGER NOT NULL DEFAULT 0 CHECK (started_calls BETWEEN 0 AND reserved_calls),
  state TEXT NOT NULL CHECK (state IN ('RESERVED', 'COMMITTED', 'UNCERTAIN')),
  lease_expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  UNIQUE (principal_user_id, idempotency_key_hash)
);

CREATE INDEX content_translation_budget_requests_active_idx
  ON content_translation_budget_requests (lease_expires_at)
  WHERE state IN ('RESERVED', 'UNCERTAIN');
CREATE INDEX content_translation_budget_requests_user_active_idx
  ON content_translation_budget_requests (principal_user_id, lease_expires_at)
  WHERE state IN ('RESERVED', 'UNCERTAIN');
CREATE INDEX content_translation_budget_requests_identity_active_idx
  ON content_translation_budget_requests (request_fingerprint, lease_expires_at)
  WHERE state IN ('RESERVED', 'UNCERTAIN');

COMMIT;
