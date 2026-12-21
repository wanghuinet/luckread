import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Pool } from 'pg'

import {
  clearLoginAccountSprayBudget,
  readLoginAccountSprayState,
  recordFailedEmailPasswordLogin,
  pruneExpiredLoginAccountSprayBudgets,
} from '../../src/neon/login-account-spray-budget-postgres.js'

const connectionString = process.env.W02_LOGIN_SPRAY_REHEARSAL_DATABASE_URL
if (!connectionString) throw new Error('W02_LOGIN_SPRAY_REHEARSAL_DATABASE_URL_REQUIRED')
const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', '::1'].includes(target.hostname) ||
    target.pathname !== '/luckread_test') {
  throw new Error('LOGIN_SPRAY_REHEARSAL_REQUIRES_DISPOSABLE_LOCAL_DATABASE')
}

const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 5000 })
const accountKey = 'hmac-sha256:k1:' + 'b'.repeat(64)

try {
  await pool.query('DROP TABLE IF EXISTS auth_login_account_spray_budgets')
  const migration = await readFile(resolve(process.cwd(), 'src/neon-postgres-migrations/0017_auth_login_account_spray_budget.sql'), 'utf8')
  await pool.query(migration)

  const concurrentAttempts = await Promise.all(
    Array.from({ length: 20 }, () => recordFailedEmailPasswordLogin(pool, accountKey)),
  )
  const state = await readLoginAccountSprayState(pool, accountKey)
  if (!state.challengeRequired || state.failedAttempts !== 20 || concurrentAttempts.filter((item) => item.challengeRequired).length < 16) {
    throw new Error('LOGIN_SPRAY_CONCURRENT_THRESHOLD_REHEARSAL_FAILED')
  }
  const challengeUntil = state.challengeUntil?.getTime()
  if (!challengeUntil || Math.max(...concurrentAttempts.map((item) => item.challengeUntil?.getTime() ?? 0)) !== challengeUntil) {
    throw new Error('LOGIN_SPRAY_CHALLENGE_WINDOW_WAS_EXTENDED')
  }

  await pool.query(
    "UPDATE auth_login_account_spray_budgets SET challenge_until = clock_timestamp() - INTERVAL '1 second', window_started_at = clock_timestamp() - INTERVAL '16 minutes' WHERE account_key = $1",
    [accountKey],
  )
  const afterExpiry = await recordFailedEmailPasswordLogin(pool, accountKey)
  if (afterExpiry.challengeRequired || afterExpiry.failedAttempts !== 1) {
    throw new Error('LOGIN_SPRAY_CHALLENGE_EXPIRY_REHEARSAL_FAILED')
  }

  await clearLoginAccountSprayBudget(pool, accountKey)
  const cleared = await readLoginAccountSprayState(pool, accountKey)
  if (cleared.failedAttempts !== 0 || cleared.challengeRequired) {
    throw new Error('LOGIN_SPRAY_SUCCESS_RESET_REHEARSAL_FAILED')
  }

  const rollingKey = 'hmac-sha256:k1:' + 'c'.repeat(64)
  await recordFailedEmailPasswordLogin(pool, rollingKey)
  await pool.query(
    "UPDATE auth_login_account_spray_budgets SET failed_attempts = 3, window_started_at = clock_timestamp() - INTERVAL '14 minutes' WHERE account_key = $1",
    [rollingKey],
  )
  const beforeRollingFailure = await pool.query(
    'SELECT window_started_at FROM auth_login_account_spray_budgets WHERE account_key = $1',
    [rollingKey],
  )
  const fourthFailure = await recordFailedEmailPasswordLogin(pool, rollingKey)
  const afterRollingFailure = await pool.query(
    'SELECT window_started_at FROM auth_login_account_spray_budgets WHERE account_key = $1',
    [rollingKey],
  )
  if (fourthFailure.failedAttempts !== 4 || fourthFailure.challengeRequired ||
      new Date(afterRollingFailure.rows[0].window_started_at).getTime() <= new Date(beforeRollingFailure.rows[0].window_started_at).getTime()) {
    throw new Error('LOGIN_SPRAY_SLIDING_WINDOW_REFRESH_REHEARSAL_FAILED')
  }
  await pool.query(
    "UPDATE auth_login_account_spray_budgets SET failed_attempts = 4, window_started_at = clock_timestamp() - INTERVAL '16 minutes' WHERE account_key = $1",
    [rollingKey],
  )
  const afterInactivity = await recordFailedEmailPasswordLogin(pool, rollingKey)
  if (afterInactivity.failedAttempts !== 1 || afterInactivity.challengeRequired) {
    throw new Error('LOGIN_SPRAY_ROLLING_WINDOW_EXPIRY_REHEARSAL_FAILED')
  }

  await recordFailedEmailPasswordLogin(pool, accountKey)
  await pool.query(
    "UPDATE auth_login_account_spray_budgets SET updated_at = clock_timestamp() - INTERVAL '31 days' WHERE account_key = $1",
    [accountKey],
  )
  const pruned = await pruneExpiredLoginAccountSprayBudgets(pool)
  if (pruned !== 1) throw new Error('LOGIN_SPRAY_RETENTION_REHEARSAL_FAILED')

  console.log('LOGIN_ACCOUNT_SPRAY_POSTGRES18_REHEARSAL_PASS concurrent=20 threshold=5 challenge=15m expiry=pass rolling-window=pass reset=pass retention=30d')
} finally {
  await pool.end()
}
