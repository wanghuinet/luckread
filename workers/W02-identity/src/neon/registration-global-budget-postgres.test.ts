import { describe, expect, it, vi } from 'vitest'
import { consumeGlobalRegistrationBudget } from './registration-global-budget-postgres.js'

const env = {
  REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-2026-12-20.v1',
  REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
  REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '1000',
  REGISTRATION_GLOBAL_BUDGET_PER_DAY: '5000',
}

function poolWith(results: number[]) {
  const query = vi.fn(async (_sql: string, _values?: unknown[]) => ({ rowCount: results.shift() ?? 1, rows: [] }))
  const release = vi.fn()
  const client = { query, release }
  return { pool: { connect: vi.fn(async () => client) }, query, release }
}

describe('W02 global registration budget', () => {
  it('consumes minute, hour and day counters in one database transaction', async () => {
    const fixture = poolWith([1, 1, 1])
    await expect(consumeGlobalRegistrationBudget(fixture.pool as never, env)).resolves.toBe(true)
    expect(fixture.query.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN', expect.stringContaining('auth_registration_global_budgets'),
      expect.stringContaining('auth_registration_global_budgets'),
      expect.stringContaining('auth_registration_global_budgets'), 'COMMIT',
    ])
    expect(fixture.query.mock.calls[1]?.[1]).toEqual(['minute', 60, env.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION, 100])
    expect(fixture.release).toHaveBeenCalledOnce()
  })

  it('rolls back all earlier increments when a later global window is exhausted', async () => {
    const fixture = poolWith([1, 1, 0])
    await expect(consumeGlobalRegistrationBudget(fixture.pool as never, env)).resolves.toBe(false)
    expect(fixture.query.mock.calls.map((call) => call[0])).toEqual([
      'BEGIN', expect.stringContaining('auth_registration_global_budgets'),
      expect.stringContaining('auth_registration_global_budgets'), 'ROLLBACK',
    ])
    expect(fixture.release).toHaveBeenCalledOnce()
  })

  it('fails closed when any global cap or policy version is missing or invalid', async () => {
    const fixture = poolWith([])
    await expect(consumeGlobalRegistrationBudget(fixture.pool as never, {
      ...env, REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: undefined,
    })).rejects.toThrow('REGISTRATION_GLOBAL_BUDGET_POLICY_UNAVAILABLE:minute')
    await expect(consumeGlobalRegistrationBudget(fixture.pool as never, {
      ...env, REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: '',
    })).rejects.toThrow('REGISTRATION_GLOBAL_BUDGET_POLICY_UNAVAILABLE:version')
    expect(fixture.pool.connect).not.toHaveBeenCalled()
  })

  it('does not persist or pass identity, email, IP, credential or challenge values', async () => {
    const fixture = poolWith([1, 1, 1])
    await consumeGlobalRegistrationBudget(fixture.pool as never, env)
    const statements = fixture.query.mock.calls.map(([sql, values]) => JSON.stringify([sql, values])).join('\n')
    expect(statements).not.toMatch(/@|password|credential|challenge|192\.0\.2\./i)
  })
})
