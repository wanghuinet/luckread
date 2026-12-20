import type { Pool } from 'pg'

/**
 * Atomically consume a per-email verification-send budget.
 * The caller supplies a keyed pseudonym; raw email addresses never reach SQL.
 * Policy: one send per 60 seconds, five per rolling hour window, ten per day window.
 */
export async function consumeEmailVerificationSendBudget(
  pool: Pool,
  emailKey: string,
  policyVersion: string,
): Promise<boolean> {
  if (!/^hmac-sha256:k1:[0-9a-f]{64}$/.test(emailKey) || !/^[a-z0-9._-]{1,128}$/.test(policyVersion)) {
    throw new Error('EMAIL_VERIFICATION_BUDGET_KEY_INVALID')
  }

  const result = await pool.query<{ emailKey: string }>(
    "WITH budget_clock AS (SELECT clock_timestamp() AS now) " +
    "INSERT INTO auth_email_verification_send_budgets " +
    "(email_key, policy_version, last_sent_at, hour_window_started_at, hour_send_count, day_window_started_at, day_send_count, created_at, updated_at) " +
    "SELECT $1, $2, budget_clock.now, budget_clock.now, 1, budget_clock.now, 1, budget_clock.now, budget_clock.now " +
    "FROM budget_clock " +
    "ON CONFLICT (email_key) DO UPDATE SET " +
    "policy_version = EXCLUDED.policy_version, last_sent_at = EXCLUDED.last_sent_at, " +
    "hour_window_started_at = CASE " +
    "WHEN auth_email_verification_send_budgets.hour_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 hour' " +
    "THEN EXCLUDED.last_sent_at ELSE auth_email_verification_send_budgets.hour_window_started_at END, " +
    "hour_send_count = CASE " +
    "WHEN auth_email_verification_send_budgets.hour_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 hour' " +
    "THEN 1 ELSE auth_email_verification_send_budgets.hour_send_count + 1 END, " +
    "day_window_started_at = CASE " +
    "WHEN auth_email_verification_send_budgets.day_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 day' " +
    "THEN EXCLUDED.last_sent_at ELSE auth_email_verification_send_budgets.day_window_started_at END, " +
    "day_send_count = CASE " +
    "WHEN auth_email_verification_send_budgets.day_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 day' " +
    "THEN 1 ELSE auth_email_verification_send_budgets.day_send_count + 1 END, " +
    "updated_at = EXCLUDED.updated_at " +
    "WHERE auth_email_verification_send_budgets.last_sent_at <= EXCLUDED.last_sent_at - INTERVAL '60 seconds' " +
    "AND (auth_email_verification_send_budgets.hour_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 hour' " +
    "OR auth_email_verification_send_budgets.hour_send_count < 5) " +
    "AND (auth_email_verification_send_budgets.day_window_started_at <= EXCLUDED.last_sent_at - INTERVAL '1 day' " +
    "OR auth_email_verification_send_budgets.day_send_count < 10) " +
    "RETURNING email_key AS \\"emailKey\\"",
    [emailKey, policyVersion],
  )
  return result.rowCount === 1
}

/**
 * Remove inactive keyed email pseudonyms after the 30-day operational retention
 * window. Called by the existing W02 scheduled publication tick.
 */
export async function pruneExpiredEmailVerificationSendBudgetsPostgres(
  pool: Pool,
): Promise<number> {
  const result = await pool.query(
    "DELETE FROM auth_email_verification_send_budgets " +
    "WHERE updated_at < clock_timestamp() - INTERVAL '30 days'",
  )
  return result.rowCount ?? 0
}
