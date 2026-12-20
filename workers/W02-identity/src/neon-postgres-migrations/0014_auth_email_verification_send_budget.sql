-- W02-owned email verification resend budget; stores only a keyed email pseudonym.
CREATE TABLE auth_email_verification_send_budgets (
  email_key TEXT PRIMARY KEY CHECK (email_key ~ '^hmac-sha256:k1:[0-9a-f]{64}
  last_sent_at TIMESTAMPTZ NOT NULL,
  hour_window_started_at TIMESTAMPTZ NOT NULL,
  hour_send_count INTEGER NOT NULL CHECK (hour_send_count BETWEEN 1 AND 5),
  day_window_started_at TIMESTAMPTZ NOT NULL,
  day_send_count INTEGER NOT NULL CHECK (day_send_count BETWEEN 1 AND 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX auth_email_verification_send_budgets_updated_idx
  ON auth_email_verification_send_budgets (updated_at);
),
  policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 128),
  last_sent_at TIMESTAMPTZ NOT NULL,
  hour_window_started_at TIMESTAMPTZ NOT NULL,
  hour_send_count INTEGER NOT NULL CHECK (hour_send_count BETWEEN 1 AND 5),
  day_window_started_at TIMESTAMPTZ NOT NULL,
  day_send_count INTEGER NOT NULL CHECK (day_send_count BETWEEN 1 AND 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX auth_email_verification_send_budgets_updated_idx
  ON auth_email_verification_send_budgets (updated_at);
