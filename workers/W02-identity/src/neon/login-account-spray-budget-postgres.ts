import type { Pool } from 'pg'

const POLICY_VERSION = 'login-account-spray-2026-12-21.v1'
const FAILURE_WINDOW_SECONDS = 15 * 60
const CHALLENGE_SECONDS = 15 * 60
const FAILURE_THRESHOLD = 5

/**
 * Domain-separated HMAC account key. Raw email addresses never enter SQL or logs.
 * Callers must pass Better Auth's canonical email value (trimmed/lowercase).
 */
export async function deriveLoginAccountSprayKey(secret: string, normalizedEmail: string): Promise<string> {
  if (new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error('LOGIN_SPRAY_HMAC_SECRET_INVALID')
  }
  if (!normalizedEmail || normalizedEmail !== normalizedEmail.trim().toLowerCase() || normalizedEmail.length > 254) {
    throw new Error('LOGIN_SPRAY_EMAIL_NOT_CANONICAL')
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode('luckread:w02:login-account-spray:v1:' + normalizedEmail),
  ))
  return 'hmac-sha256:k1:' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export type LoginAccountSprayState = {
  failedAttempts: number
  challengeRequired: boolean
  challengeUntil: Date | null
}

function validateKey(key: string): void {
  if (!/^hmac-sha256:k1:[0-9a-f]{64}$/.test(key)) {
    throw new Error('LOGIN_SPRAY_ACCOUNT_KEY_INVALID')
  }
}

/**
 * Atomically records one confirmed email/password failure.
 * A challenge is issued once per 15-minute failure window and is never extended
 * by further attacker-controlled failures during that challenge window.
 * After challenge expiry, the next failure starts a fresh bounded window.
 */
export async function recordFailedEmailPasswordLogin(
  pool: Pool,
  accountKey: string,
): Promise<LoginAccountSprayState> {
  validateKey(accountKey)
  const result = await pool.query<{
    failed_attempts: number
    challenge_until: Date | string | null
    challenge_required: boolean
  }>(
    "WITH budget_clock AS (SELECT clock_timestamp() AS now) " +
    "INSERT INTO auth_login_account_spray_budgets " +
    "(account_key, policy_version, window_started_at, failed_attempts, challenge_until, created_at, updated_at) " +
    "SELECT $1, $2, budget_clock.now, 1, NULL, budget_clock.now, budget_clock.now FROM budget_clock " +
    "ON CONFLICT (account_key) DO UPDATE SET " +
    "policy_version = EXCLUDED.policy_version, " +
    "window_started_at = CASE " +
    "WHEN auth_login_account_spray_budgets.challenge_until IS NOT NULL " +
    "AND auth_login_account_spray_budgets.challenge_until > EXCLUDED.updated_at " +
    "THEN auth_login_account_spray_budgets.window_started_at " +
    "WHEN auth_login_account_spray_budgets.challenge_until IS NOT NULL " +
    "AND auth_login_account_spray_budgets.challenge_until <= EXCLUDED.updated_at " +
    "THEN EXCLUDED.updated_at " +
    "WHEN auth_login_account_spray_budgets.window_started_at <= EXCLUDED.updated_at - INTERVAL '15 minutes' " +
    "THEN EXCLUDED.updated_at ELSE EXCLUDED.updated_at END, " +
    "failed_attempts = CASE " +
    "WHEN auth_login_account_spray_budgets.challenge_until IS NOT NULL " +
    "AND auth_login_account_spray_budgets.challenge_until <= EXCLUDED.updated_at " +
    "THEN 1 " +
    "WHEN auth_login_account_spray_budgets.window_started_at <= EXCLUDED.updated_at - INTERVAL '15 minutes' " +
    "THEN 1 ELSE LEAST(auth_login_account_spray_budgets.failed_attempts + 1, 1000000) END, " +
    "challenge_until = CASE " +
    "WHEN auth_login_account_spray_budgets.challenge_until IS NOT NULL " +
    "AND auth_login_account_spray_budgets.challenge_until > EXCLUDED.updated_at " +
    "THEN auth_login_account_spray_budgets.challenge_until " +
    "WHEN auth_login_account_spray_budgets.challenge_until IS NOT NULL " +
    "AND auth_login_account_spray_budgets.challenge_until <= EXCLUDED.updated_at " +
    "THEN NULL " +
    "WHEN auth_login_account_spray_budgets.window_started_at <= EXCLUDED.updated_at - INTERVAL '15 minutes' " +
    "THEN NULL " +
    "WHEN auth_login_account_spray_budgets.failed_attempts + 1 >= $3 " +
    "THEN EXCLUDED.updated_at + INTERVAL '15 minutes' ELSE NULL END, " +
    "updated_at = EXCLUDED.updated_at " +
    "RETURNING failed_attempts, challenge_until, (challenge_until IS NOT NULL AND challenge_until > clock_timestamp()) AS challenge_required",
    [accountKey, POLICY_VERSION, FAILURE_THRESHOLD],
  )
  const row = result.rows[0]
  if (!row) throw new Error('LOGIN_SPRAY_BUDGET_WRITE_FAILED')
  const challengeUntil = row.challenge_until === null ? null :
    row.challenge_until instanceof Date ? row.challenge_until : new Date(row.challenge_until)
  return {
    failedAttempts: Number(row.failed_attempts),
    challengeRequired: row.challenge_required === true,
    challengeUntil,
  }
}

export async function readLoginAccountSprayState(
  pool: Pool,
  accountKey: string,
): Promise<LoginAccountSprayState> {
  validateKey(accountKey)
  const result = await pool.query<{
    failed_attempts: number
    window_started_at: Date | string
    challenge_until: Date | string | null
    challenge_required: boolean
  }>(
    "SELECT failed_attempts, window_started_at, challenge_until, " +
    "(challenge_until IS NOT NULL AND challenge_until > clock_timestamp()) AS challenge_required " +
    "FROM auth_login_account_spray_budgets WHERE account_key = $1 " +
    "AND (challenge_until > clock_timestamp() OR window_started_at > clock_timestamp() - INTERVAL '15 minutes')",
    [accountKey],
  )
  const row = result.rows[0]
  if (!row) return { failedAttempts: 0, challengeRequired: false, challengeUntil: null }
  const challengeUntil = row.challenge_until === null ? null :
    row.challenge_until instanceof Date ? row.challenge_until : new Date(row.challenge_until)
  return {
    failedAttempts: Number(row.failed_attempts),
    challengeRequired: row.challenge_required === true,
    challengeUntil,
  }
}

/** A successful password sign-in clears only the matching pseudonymous budget. */
export async function clearLoginAccountSprayBudget(pool: Pool, accountKey: string): Promise<void> {
  validateKey(accountKey)
  await pool.query(
    'DELETE FROM auth_login_account_spray_budgets WHERE account_key = $1',
    [accountKey],
  )
}

export async function pruneExpiredLoginAccountSprayBudgets(pool: Pool): Promise<number> {
  const result = await pool.query(
    "DELETE FROM auth_login_account_spray_budgets " +
    "WHERE updated_at < clock_timestamp() - INTERVAL '30 days'",
  )
  return result.rowCount ?? 0
}

export const LOGIN_ACCOUNT_SPRAY_POLICY = {
  version: POLICY_VERSION,
  failureThreshold: FAILURE_THRESHOLD,
  failureWindowSeconds: FAILURE_WINDOW_SECONDS,
  challengeSeconds: CHALLENGE_SECONDS,
} as const
