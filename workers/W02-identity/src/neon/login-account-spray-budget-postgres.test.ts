import { describe, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'

import {
  clearLoginAccountSprayBudget,
  deriveLoginAccountSprayKey,
  LOGIN_ACCOUNT_SPRAY_POLICY,
  pruneExpiredLoginAccountSprayBudgets,
  readLoginAccountSprayState,
  recordFailedEmailPasswordLogin,
} from './login-account-spray-budget-postgres.js'

const key = 'hmac-sha256:k1:' + 'a'.repeat(64)

function poolWithQuery(query: ReturnType<typeof vi.fn>): Pool {
  return { query } as unknown as Pool
}

describe('login account spray budget', () => {
  it('derives a stable domain-separated HMAC pseudonym without exposing the email', async () => {
    const first = await deriveLoginAccountSprayKey('s'.repeat(32), 'person@example.com')
    const second = await deriveLoginAccountSprayKey('s'.repeat(32), 'person@example.com')
    expect(first).toBe(second)
    expect(first).toMatch(/^hmac-sha256:k1:[0-9a-f]{64}$/)
    expect(first).not.toContain('person@example.com')
    await expect(deriveLoginAccountSprayKey('short', 'person@example.com')).rejects.toThrow('LOGIN_SPRAY_HMAC_SECRET_INVALID')
    await expect(deriveLoginAccountSprayKey('s'.repeat(32), 'Person@example.com')).rejects.toThrow('LOGIN_SPRAY_EMAIL_NOT_CANONICAL')
  })

  it('uses one atomic database upsert and returns the challenge expiry', async () => {
    const challengeUntil = new Date(Date.now() + 15 * 60 * 1000)
    const query = vi.fn().mockResolvedValue({
      rows: [{ failed_attempts: 5, challenge_until: challengeUntil, challenge_required: true }],
      rowCount: 1,
    })
    const state = await recordFailedEmailPasswordLogin(poolWithQuery(query), key)
    expect(state.failedAttempts).toBe(5)
    expect(state.challengeRequired).toBe(true)
    expect(state.challengeUntil).toEqual(challengeUntil)
    expect(query).toHaveBeenCalledTimes(1)
    expect(String(query.mock.calls[0][0])).toContain('ON CONFLICT (account_key) DO UPDATE')
    expect(String(query.mock.calls[0][0])).toContain('ELSE EXCLUDED.updated_at END')
    expect(String(query.mock.calls[0][0])).toContain('challenge_until > EXCLUDED.updated_at')
    expect(query.mock.calls[0][1]).toEqual([key, LOGIN_ACCOUNT_SPRAY_POLICY.version, 5])
  })

  it('does not report an expired challenge as required', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ failed_attempts: 5, window_started_at: new Date(Date.now() - 60_000), challenge_until: new Date(Date.now() - 1) }],
      rowCount: 1,
    })
    const state = await readLoginAccountSprayState(poolWithQuery(query), key)
    expect(state.challengeRequired).toBe(false)
    expect(state.failedAttempts).toBe(5)
  })

  it('returns an empty state when no active failure window exists', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 })
    await expect(readLoginAccountSprayState(poolWithQuery(query), key)).resolves.toEqual({
      failedAttempts: 0, challengeRequired: false, challengeUntil: null,
    })
  })

  it('clears only the account pseudonym after successful sign-in', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 })
    await clearLoginAccountSprayBudget(poolWithQuery(query), key)
    expect(query).toHaveBeenCalledWith(
      'DELETE FROM auth_login_account_spray_budgets WHERE account_key = $1',
      [key],
    )
  })

  it('prunes rows after the bounded 30-day retention', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 3 })
    await expect(pruneExpiredLoginAccountSprayBudgets(poolWithQuery(query))).resolves.toBe(3)
    expect(String(query.mock.calls[0][0])).toContain("INTERVAL '30 days'")
  })
})
