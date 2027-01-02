import { describe, expect, it, vi } from 'vitest'
import { createPostgresTranslationBudgetStore } from './content-translation-budget-store-postgres.js'

const policy = {
  global_daily_calls: 1000,
  user_daily_calls: 50,
  global_concurrency: 2,
  user_concurrency: 1,
  max_calls_per_request: 22,
  lease_seconds: 3600,
}

function fakePool(options: { globalUsed?: number; userUsed?: number; existing?: Array<{ request_fingerprint: string; state: string }> } = {}) {
  const statements: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      statements.push({ sql, values })
      if (sql.includes('FROM content_translation_budget_policy')) return { rows: [policy] }
      if (sql.includes("AT TIME ZONE 'UTC'")) return { rows: [{ usage_day: '2027-01-02' }] }
      if (sql.includes("scope_type = 'GLOBAL'") && sql.includes('FOR UPDATE')) {
        return { rows: [{ used_calls: options.globalUsed ?? 0, reserved_calls: 0 }] }
      }
      if (sql.includes("scope_type = 'USER'") && sql.includes('FOR UPDATE') && sql.includes('used_calls')) {
        return { rows: [{ used_calls: options.userUsed ?? 0, reserved_calls: 0 }] }
      }
      if (sql.includes('SELECT request_fingerprint')) return { rows: options.existing ?? [] }
      if (sql.includes('SELECT count(*)::text')) return { rows: [{ count: '0' }] }
      if (sql.includes('SELECT principal_user_id, usage_day::text')) {
        return { rows: [{ principal_user_id: 'user-1', usage_day: '2027-01-02', reserved_calls: 22, state: 'RESERVED' }] }
      }
      return { rows: [], rowCount: 1 }
    }),
    release: vi.fn(),
  }
  return {
    statements,
    client,
    pool: { connect: vi.fn(async () => client) },
  }
}

describe('W03 PostgreSQL translation hard-budget ledger', () => {
  it('atomically reserves global and user daily capacity and records the idempotency key', async () => {
    const fake = fakePool()
    const store = createPostgresTranslationBudgetStore(fake.pool as never)
    const lease = await store.reserve({
      principalUserId: 'user-1',
      idempotencyKey: 'request-1',
      requestFingerprint: 'a'.repeat(64), requestedCalls: 22,
    })
    expect(lease).toMatchObject({
      principalUserId: 'user-1',
      usageDay: '2027-01-02',
      reservedCalls: 22,
    })
    expect(fake.statements.some((item) => item.sql.includes('content_translation_budget_requests') && item.sql.includes('INSERT'))).toBe(true)
    expect(fake.statements.filter((item) => item.sql.includes('reserved_calls = reserved_calls +')).length).toBe(2)
    expect(fake.statements.some((item) => item.sql === 'COMMIT')).toBe(true)
  })

  it('fails closed when the global daily budget cannot fit the maximum reservation', async () => {
    const fake = fakePool({ globalUsed: 990 })
    const store = createPostgresTranslationBudgetStore(fake.pool as never)
    await expect(store.reserve({
      principalUserId: 'user-1',
      idempotencyKey: 'request-2',
      requestFingerprint: 'b'.repeat(64), requestedCalls: 22,
    })).rejects.toThrow('W03_TRANSLATION_BUDGET_EXHAUSTED')
    expect(fake.statements.some((item) => item.sql.includes('content_translation_budget_requests') && item.sql.includes('INSERT'))).toBe(false)
    expect(fake.statements.some((item) => item.sql === 'ROLLBACK')).toBe(true)
  })

  it('rejects reusing an idempotency key with a different request fingerprint', async () => {
    const fake = fakePool({ existing: [{ request_fingerprint: 'c'.repeat(64), state: 'COMMITTED' }] })
    const store = createPostgresTranslationBudgetStore(fake.pool as never)
    await expect(store.checkIdempotency({
      principalUserId: 'user-1',
      idempotencyKey: 'request-3',
      requestFingerprint: 'd'.repeat(64),
    })).rejects.toThrow('W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED')
  })

  it('settles actual started calls and releases unused reservation in one transaction', async () => {
    const fake = fakePool()
    const store = createPostgresTranslationBudgetStore(fake.pool as never)
    await store.settle({
      requestId: '00000000-0000-4000-8000-000000000001',
      principalUserId: 'user-1',
      usageDay: '2027-01-02',
      reservedCalls: 22,
    }, 3)
    expect(fake.statements.filter((item) => item.sql.includes('reserved_calls = reserved_calls -')).length).toBe(2)
    expect(fake.statements.some((item) => item.sql.includes("state = 'COMMITTED'"))).toBe(true)
    expect(fake.statements.some((item) => item.sql === 'COMMIT')).toBe(true)
  })
  it('retains the full daily reservation and concurrency lease after an uncertain provider timeout', async () => {
    const fake = fakePool()
    const store = createPostgresTranslationBudgetStore(fake.pool as never)
    await store.settle({
      requestId: '00000000-0000-4000-8000-000000000001',
      principalUserId: 'user-1',
      usageDay: '2027-01-02',
      reservedCalls: 22,
    }, 1, undefined, true)
    expect(fake.statements.some((item) => item.sql.includes("state = 'UNCERTAIN'"))).toBe(true)
    expect(fake.statements.some((item) => item.sql.includes('reserved_calls = reserved_calls -'))).toBe(false)
    expect(fake.statements.some((item) => item.sql === 'COMMIT')).toBe(true)
  })

})
