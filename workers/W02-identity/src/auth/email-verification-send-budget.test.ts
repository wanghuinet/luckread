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
    expect(limiter.limit).toHaveBeenCalledOnce()
    expect(String(limiter.limit.mock.calls[0]?.[0]?.key)).not.toContain('person@example.test')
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
})
