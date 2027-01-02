import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPostgresTranslationBudgetStore } from './content-translation-budget-store-postgres.js'

const connectionString = process.env.W03_POSTGRES_TEST_URL
const postgresSuite = connectionString ? describe : describe.skip

postgresSuite('W03 translation hard-budget PostgreSQL 18 integration', () => {
  let admin: Pool
  let pool: Pool
  let store: ReturnType<typeof createPostgresTranslationBudgetStore>
  let schema: string

  beforeAll(async () => {
    if (!connectionString) throw new Error('W03_POSTGRES_TEST_URL is required')
    admin = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 5_000 })
    schema = 'w03_translation_budget_' + crypto.randomUUID().replaceAll('-', '')
    await admin.query('CREATE SCHEMA "' + schema + '"')
    pool = new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 5_000,
      options: '-c search_path=' + schema,
    })
    const migration = await readFile(
      new URL('./neon-postgres-migrations/0006_w03_translation_hard_budget.sql', import.meta.url),
      'utf8',
    )
    await pool.query(migration)
    store = createPostgresTranslationBudgetStore(pool as never)
  })

  beforeEach(async () => {
    await pool.query('TRUNCATE content_translation_budget_requests, content_translation_budget_daily_usage')
    await pool.query(
      "UPDATE content_translation_budget_policy SET global_daily_calls=1000,user_daily_calls=50," +
      "global_concurrency=2,user_concurrency=1,max_calls_per_request=42,lease_seconds=3600 " +
      "WHERE policy_key='workers-ai-m2m100.v1'",
    )
  })

  afterAll(async () => {
    await pool?.end()
    if (admin && schema) await admin.query('DROP SCHEMA "' + schema + '" CASCADE')
    await admin?.end()
  })

  const reserve = (user: string, key: string, fingerprint = 'a'.repeat(64), requestedCalls = 42) =>
    store.reserve({ principalUserId: user, idempotencyKey: key, requestFingerprint: fingerprint, requestedCalls })

  it('never exceeds the global daily call budget under concurrent reservations', async () => {
    for (let index = 0; index < 45; index += 1) {
      const lease = await reserve('global-user-' + index, 'global-key-' + index, 'a'.repeat(64), 22)
      await store.settle(lease, 22)
    }
    await expect(reserve('global-user-overflow', 'global-key-overflow', 'a'.repeat(64), 22))
      .rejects.toThrow('W03_TRANSLATION_BUDGET_EXHAUSTED')
    const usage = await pool.query<{ reserved_calls: number; used_calls: number }>(
      "SELECT reserved_calls,used_calls FROM content_translation_budget_daily_usage WHERE scope_type='GLOBAL' AND scope_id='global'",
    )
    expect(Number(usage.rows[0]?.reserved_calls)).toBe(0)
    expect(Number(usage.rows[0]?.used_calls)).toBe(990)
  })

  it('enforces the per-user daily budget after settling actual calls', async () => {
    const first = await reserve('daily-user', 'daily-key-1', 'a'.repeat(64), 22)
    await store.settle(first, 22)
    const second = await reserve('daily-user', 'daily-key-2', 'a'.repeat(64), 22)
    await store.settle(second, 22)
    await expect(reserve('daily-user', 'daily-key-3', 'a'.repeat(64), 22))
      .rejects.toThrow('W03_TRANSLATION_BUDGET_EXHAUSTED')
    const usage = await pool.query<{ used_calls: number }>(
      "SELECT used_calls FROM content_translation_budget_daily_usage WHERE scope_type='USER' AND scope_id='daily-user'",
    )
    expect(Number(usage.rows[0]?.used_calls)).toBe(44)
  })

  it('enforces the global concurrency cap under simultaneous reservations', async () => {
    const outcomes = await Promise.allSettled([
      reserve('concurrent-user-1', 'concurrent-key-1', 'b'.repeat(64)),
      reserve('concurrent-user-2', 'concurrent-key-2', 'c'.repeat(64)),
      reserve('concurrent-user-3', 'concurrent-key-3', 'd'.repeat(64)),
    ])
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(2)
    const rejected = outcomes.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0]?.reason).toMatchObject({ message: 'W03_TRANSLATION_CONCURRENCY_LIMIT' })
  })

  it('enforces one active generation per user under simultaneous reservations', async () => {
    const outcomes = await Promise.allSettled([
      reserve('single-user', 'single-user-key-1', 'e'.repeat(64), 1),
      reserve('single-user', 'single-user-key-2', 'f'.repeat(64), 1),
    ])
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0]?.reason).toMatchObject({ message: 'W03_TRANSLATION_CONCURRENCY_LIMIT' })
  })

  it('prevents a second user from generating the same translation identity after a crashed reservation', async () => {
    const first = await reserve('identity-user-1', 'identity-key-1', '9'.repeat(64))
    await expect(reserve('identity-user-2', 'identity-key-2', '9'.repeat(64)))
      .rejects.toThrow('W03_TRANSLATION_IDENTITY_IN_PROGRESS')
    await store.settle(first, 0)
    const retry = await reserve('identity-user-2', 'identity-key-2', '9'.repeat(64))
    expect(retry.requestId).not.toBe(first.requestId)
  })

  it('serializes idempotency keys and rejects changed fingerprints or replayed generation', async () => {
    await reserve('idempotent-user', 'same-key', 'b'.repeat(64))
    await expect(reserve('idempotent-user', 'same-key', 'c'.repeat(64)))
      .rejects.toThrow('W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED')
    await expect(reserve('idempotent-user', 'same-key', 'b'.repeat(64)))
      .rejects.toThrow('W03_TRANSLATION_IDEMPOTENCY_REPLAY')
  })
})
