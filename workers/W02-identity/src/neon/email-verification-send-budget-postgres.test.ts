import { describe, expect, it, vi } from 'vitest'
import { consumeEmailVerificationSendBudget, pruneExpiredEmailVerificationSendBudgetsPostgres } from './email-verification-send-budget-postgres.js'

describe('PostgreSQL email verification send budget', () => {
  it('atomically consumes the per-email cooldown and hour/day windows', async () => {
    const pool = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ emailKey: 'hmac-sha256:k1:' + 'b'.repeat(64) }] })) }
    const key = 'hmac-sha256:k1:' + 'b'.repeat(64)
    await expect(consumeEmailVerificationSendBudget(pool as never, key, 'email-verification-send-2026-12-20.v1')).resolves.toBe(true)
    const [sql, values] = pool.query.mock.calls[0] as unknown as [string, unknown[]]
    expect(sql).toContain('auth_email_verification_send_budgets')
    expect(sql).toContain('policy_version')
    expect(sql).toContain("INTERVAL '60 seconds'")
    expect(sql).toContain("INTERVAL '1 hour'")
    expect(sql).toContain("INTERVAL '1 day'")
    expect(values).toEqual([key, 'email-verification-send-2026-12-20.v1'])
  })

  it('returns denied when cooldown or hourly/daily budget prevents an upsert', async () => {
    const pool = { query: vi.fn(async () => ({ rowCount: 0, rows: [] })) }
    await expect(consumeEmailVerificationSendBudget(pool as never, 'hmac-sha256:k1:' + 'c'.repeat(64), 'email-verification-send-2026-12-20.v1')).resolves.toBe(false)
  })

  it('rejects raw or malformed email keys before querying PostgreSQL', async () => {
    const pool = { query: vi.fn() }
    await expect(consumeEmailVerificationSendBudget(pool as never, 'person@example.test', 'email-verification-send-2026-12-20.v1')).rejects.toThrow('EMAIL_VERIFICATION_BUDGET_KEY_INVALID')
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('prunes expired keyed email pseudonyms after the 30-day retention window', async () => {
    const pool = { query: vi.fn(async (_sql: string, _values?: unknown[]) => ({ rowCount: 3, rows: [] })) }
    await expect(pruneExpiredEmailVerificationSendBudgetsPostgres(pool as never)).resolves.toBe(3)
    expect(String(pool.query.mock.calls[0]?.[0])).toContain("INTERVAL '30 days'")
  })
})
