import { describe, expect, it, vi } from 'vitest'
import { enforceEmailVerificationSendBudget } from './email-verification-send-budget.js'

const secret = 'f'.repeat(32)
const request = (email: unknown) => new Request('https://luckread-w02.internal/api/auth/send-verification-email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.42' },
  body: JSON.stringify({ email }),
})

describe('W02 email verification send budget', () => {
  it('uses keyed per-email edge budgets and durable cooldown without exposing raw email', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    const pool = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ emailKey: 'hmac-sha256:k1:' + 'a'.repeat(64) }] })) }
    const result = await enforceEmailVerificationSendBudget(
      request('Person@example.test'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_SESSION_WRITE_LIMITER: limiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: true, allowed: true })
    expect(limiter.limit).toHaveBeenCalledTimes(2)
    const edgeKeys = limiter.limit.mock.calls.map((call) => String(call[0]?.key))
    expect(edgeKeys.some((key) => key.startsWith('auth-email-verification:v1:ip:'))).toBe(true)
    expect(edgeKeys.some((key) => key.startsWith('auth-email-verification:v1:email:'))).toBe(true)
    expect(edgeKeys.every((key) => !key.includes('person@example.test') && !key.includes('203.0.113.42'))).toBe(true)
    expect(pool.query).toHaveBeenCalledOnce()
    const serialized = JSON.stringify(pool.query.mock.calls)
    expect(serialized).not.toContain('person@example.test')
    expect(serialized).not.toContain('203.0.113.42')
    expect(serialized).toMatch(/hmac-sha256:k1:[0-9a-f]{64}/)
  })

  it('does not write the durable budget after the edge email budget is exhausted', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: false })) }
    const pool = { query: vi.fn() }
    const result = await enforceEmailVerificationSendBudget(
      request('person@example.test'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_SESSION_WRITE_LIMITER: limiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: true, allowed: false })
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('denies when the recipient budget is exhausted after the IP budget passes', async () => {
    const limiter = {
      limit: vi.fn()
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false }),
    }
    const pool = { query: vi.fn() }
    const result = await enforceEmailVerificationSendBudget(
      request('person@example.test'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_SESSION_WRITE_LIMITER: limiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: true, allowed: false })
    expect(limiter.limit).toHaveBeenCalledTimes(2)
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('leaves malformed requests to Better Auth validation without consuming a budget', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    const pool = { query: vi.fn() }
    const result = await enforceEmailVerificationSendBudget(
      request('not-an-email'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_SESSION_WRITE_LIMITER: limiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: false })
    expect(limiter.limit).not.toHaveBeenCalled()
    expect(pool.query).not.toHaveBeenCalled()
  })
  it('fails closed when the edge limiter is unavailable or malformed', async () => {
    const pool = { query: vi.fn() }
    for (const limiter of [
      { limit: vi.fn(async () => { throw new Error('limiter offline') }) },
      { limit: vi.fn(async () => ({ success: 'yes' })) },
      undefined,
    ]) {
      await expect(enforceEmailVerificationSendBudget(
        request('person@example.test'),
        {
          CLOUDFLARE_ENV: 'production',
          REGISTRATION_FINGERPRINT_KEY_K1: secret,
          AUTH_SESSION_WRITE_LIMITER: limiter,
        } as never,
        pool as never,
      )).rejects.toThrow()
    }
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('fails closed when the keyed budget secret or trusted client IP is unavailable', async () => {
    const pool = { query: vi.fn() }
    const limiter = { limit: vi.fn(async () => ({ success: true })) }
    await expect(enforceEmailVerificationSendBudget(
      request('person@example.test'),
      { CLOUDFLARE_ENV: 'production', AUTH_SESSION_WRITE_LIMITER: limiter } as never,
      pool as never,
    )).rejects.toThrow('EMAIL_VERIFICATION_BUDGET_SECRET_UNAVAILABLE')
    await expect(enforceEmailVerificationSendBudget(
      new Request('https://luckread-w02.internal/api/auth/send-verification-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'person@example.test' }),
      }),
      { CLOUDFLARE_ENV: 'production', REGISTRATION_FINGERPRINT_KEY_K1: secret, AUTH_SESSION_WRITE_LIMITER: limiter } as never,
      pool as never,
    )).rejects.toThrow('EMAIL_VERIFICATION_TRUSTED_CLIENT_IP_UNAVAILABLE')
    expect(pool.query).not.toHaveBeenCalled()
  })

})
