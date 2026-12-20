import type { Pool } from 'pg'

export type RegistrationGlobalBudgetEnv = {
  REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION?: string
  REGISTRATION_GLOBAL_BUDGET_PER_MINUTE?: string
  REGISTRATION_GLOBAL_BUDGET_PER_HOUR?: string
  REGISTRATION_GLOBAL_BUDGET_PER_DAY?: string
}

type Budget = { name: 'minute' | 'hour' | 'day'; seconds: number; limit: number }

function positiveLimit(value: string | undefined, name: string): number {
  if (!value || !/^[1-9][0-9]{0,8}$/.test(value)) {
    throw new Error('REGISTRATION_GLOBAL_BUDGET_POLICY_UNAVAILABLE:' + name)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error('REGISTRATION_GLOBAL_BUDGET_POLICY_UNAVAILABLE:' + name)
  }
  return parsed
}

/**
 * Consume all global registration windows in one PostgreSQL transaction.
 * The three counters are single-row, database-clock windows shared by every
 * W02 isolate. A denial rolls back earlier window increments in this request.
 * Caps are intentionally mandatory runtime policy inputs; no default production
 * quota is invented in code.
 */
export async function consumeGlobalRegistrationBudget(
  pool: Pool,
  env: RegistrationGlobalBudgetEnv,
): Promise<boolean> {
  const policyVersion = env.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION?.trim() ?? ''
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(policyVersion)) {
    throw new Error('REGISTRATION_GLOBAL_BUDGET_POLICY_UNAVAILABLE:version')
  }
  const budgets: Budget[] = [
    { name: 'minute', seconds: 60, limit: positiveLimit(env.REGISTRATION_GLOBAL_BUDGET_PER_MINUTE, 'minute') },
    { name: 'hour', seconds: 3600, limit: positiveLimit(env.REGISTRATION_GLOBAL_BUDGET_PER_HOUR, 'hour') },
    { name: 'day', seconds: 86400, limit: positiveLimit(env.REGISTRATION_GLOBAL_BUDGET_PER_DAY, 'day') },
  ]

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    for (const budget of budgets) {
      const result = await client.query(
        "WITH budget_clock AS (SELECT to_timestamp(floor(extract(epoch FROM clock_timestamp()) / $2) * $2) AS window_start) " +
        "INSERT INTO auth_registration_global_budgets " +
        "(budget_name, policy_version, window_seconds, window_started_at, request_count, max_requests, updated_at) " +
        "SELECT $1, $3, $2, budget_clock.window_start, 1, $4, clock_timestamp() FROM budget_clock " +
        "ON CONFLICT (budget_name) DO UPDATE SET " +
        "policy_version = EXCLUDED.policy_version, window_seconds = EXCLUDED.window_seconds, " +
        "window_started_at = EXCLUDED.window_started_at, " +
        "request_count = CASE WHEN auth_registration_global_budgets.window_started_at < EXCLUDED.window_started_at " +
        "THEN 1 ELSE auth_registration_global_budgets.request_count + 1 END, " +
        "max_requests = EXCLUDED.max_requests, updated_at = clock_timestamp() " +
        "WHERE auth_registration_global_budgets.window_started_at < EXCLUDED.window_started_at " +
        "OR (auth_registration_global_budgets.window_started_at = EXCLUDED.window_started_at " +
        "AND auth_registration_global_budgets.request_count < EXCLUDED.max_requests) " +
        "RETURNING request_count",
        [budget.name, budget.seconds, policyVersion, budget.limit],
      )
      if (result.rowCount !== 1) {
        await client.query('ROLLBACK')
        transactionOpen = false
        return false
      }
    }
    await client.query('COMMIT')
    transactionOpen = false
    return true
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original database failure */ }
    }
    throw error
  } finally {
    client.release()
  }
}
