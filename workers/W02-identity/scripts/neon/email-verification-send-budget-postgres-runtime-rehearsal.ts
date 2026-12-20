import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import {
  consumeEmailVerificationSendBudget,
  pruneExpiredEmailVerificationSendBudgetsPostgres,
} from '../../src/neon/email-verification-send-budget-postgres.js'

const databaseUrl = process.env.W02_EMAIL_BUDGET_REHEARSAL_DATABASE_URL
if (!databaseUrl) {
  throw new Error('W02_EMAIL_BUDGET_REHEARSAL_DATABASE_URL_REQUIRED')
}

const parsedUrl = new URL(databaseUrl)
const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\\//, ''))
if (!/(test|rehearsal|ci)/i.test(databaseName)) {
  throw new Error('EMAIL_BUDGET_REHEARSAL_REQUIRES_DEDICATED_TEST_DATABASE')
}

const adminPool = new Pool({ connectionString: databaseUrl, max: 2, connectionTimeoutMillis: 5_000 })
const schema = 'email_budget_rehearsal_' + randomUUID().replaceAll('-', '')
const emailKey = 'hmac-sha256:k1:' + 'd'.repeat(64)
const policyVersion = 'email-verification-send-2026-12-20.v1'
let scopedPool: Pool | undefined

function assert(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code)
}

async function main(): Promise<void> {
  const version = await adminPool.query<{ server_version_num: string }>(
    'SELECT current_setting(\'server_version_num\') AS server_version_num',
  )
  const versionNumber = Number(version.rows[0]?.server_version_num)
  assert(versionNumber >= 180000 && versionNumber < 190000, 'POSTGRESQL_18_REQUIRED')

  await adminPool.query('CREATE SCHEMA "' + schema + '"')
  scopedPool = new Pool({
    connectionString: databaseUrl,
    max: 12,
    connectionTimeoutMillis: 5_000,
    options: '-c search_path=' + schema,
  })

  await scopedPool.query(`
    CREATE TABLE auth_email_verification_send_budgets (
      email_key TEXT PRIMARY KEY CHECK (email_key ~ '^hmac-sha256:k1:[0-9a-f]{64}$'),
      policy_version TEXT NOT NULL,
      last_sent_at TIMESTAMPTZ NOT NULL,
      hour_window_started_at TIMESTAMPTZ NOT NULL,
      hour_send_count INTEGER NOT NULL CHECK (hour_send_count BETWEEN 1 AND 5),
      day_window_started_at TIMESTAMPTZ NOT NULL,
      day_send_count INTEGER NOT NULL CHECK (day_send_count BETWEEN 1 AND 10),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    )
  `)

  // Concurrent first sends must serialize through the single conditional UPSERT.
  const concurrent = await Promise.all(
    Array.from({ length: 12 }, () =>
      consumeEmailVerificationSendBudget(scopedPool!, emailKey, policyVersion)),
  )
  assert(concurrent.filter(Boolean).length === 1, 'CONCURRENT_FIRST_SEND_NOT_ATOMIC')

  const immediate = await consumeEmailVerificationSendBudget(scopedPool, emailKey, policyVersion)
  assert(immediate === false, 'IMMEDIATE_RESEND_COOLDOWN_NOT_ENFORCED')

  const persisted = await scopedPool.query<{
    email_key: string
    policy_version: string
    hour_send_count: number
    day_send_count: number
  }>(
    'SELECT email_key, policy_version, hour_send_count, day_send_count FROM auth_email_verification_send_budgets',
  )
  assert(persisted.rowCount === 1, 'BUDGET_ROW_MISSING')
  assert(persisted.rows[0]?.email_key === emailKey, 'EMAIL_PSEUDONYM_NOT_PERSISTED')
  assert(persisted.rows[0]?.policy_version === policyVersion, 'POLICY_VERSION_NOT_PERSISTED')
  const columns = await scopedPool.query<{ column_name: string }>(
    'SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2',
    [schema, 'auth_email_verification_send_budgets'],
  )
  assert(!columns.rows.some((row) => /email(?!_key)/i.test(row.column_name)), 'RAW_EMAIL_COLUMN_PRESENT')

  // Independently prove the rolling hour and day caps return denied.
  await scopedPool.query(
    `UPDATE auth_email_verification_send_budgets
     SET last_sent_at = clock_timestamp() - INTERVAL '61 seconds',
         hour_window_started_at = clock_timestamp() - INTERVAL '30 minutes',
         hour_send_count = 5,
         day_window_started_at = clock_timestamp() - INTERVAL '2 hours',
         day_send_count = 1`,
  )
  assert(
    !(await consumeEmailVerificationSendBudget(scopedPool, emailKey, policyVersion)),
    'HOURLY_CAP_NOT_ENFORCED',
  )

  await scopedPool.query(
    `UPDATE auth_email_verification_send_budgets
     SET last_sent_at = clock_timestamp() - INTERVAL '61 seconds',
         hour_window_started_at = clock_timestamp() - INTERVAL '2 hours',
         hour_send_count = 1,
         day_window_started_at = clock_timestamp() - INTERVAL '12 hours',
         day_send_count = 10`,
  )
  assert(
    !(await consumeEmailVerificationSendBudget(scopedPool, emailKey, policyVersion)),
    'DAILY_CAP_NOT_ENFORCED',
  )

  await scopedPool.query(
    "UPDATE auth_email_verification_send_budgets SET updated_at = clock_timestamp() - INTERVAL '31 days'",
  )
  const pruned = await pruneExpiredEmailVerificationSendBudgetsPostgres(scopedPool)
  assert(pruned === 1, 'THIRTY_DAY_RETENTION_NOT_ENFORCED')

  console.info(JSON.stringify({
    event: 'w02.email_verification_budget.runtime_rehearsal_passed',
    postgresMajor: 18,
    concurrentAttempts: concurrent.length,
    concurrentAccepted: concurrent.filter(Boolean).length,
    cooldownDenied: immediate === false,
    hourlyCapDenied: true,
    dailyCapDenied: true,
    rawEmailPersisted: false,
    retentionRowsPruned: pruned,
    policyVersion,
  }))
}

try {
  await main()
} finally {
  await scopedPool?.end()
  await adminPool.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE').catch(() => undefined)
  await adminPool.end()
}
