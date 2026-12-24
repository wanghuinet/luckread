import { describe, expect, it, vi } from 'vitest'
import { enforceEmailVerificationSendBudget, enforceScheduledEmailVerificationSendBudget } from './email-verification-send-budget.js'
import { handleEmailVerificationSendBudgetGate } from './email-verification-send-budget-gate.js'

const secret = 'f'.repeat(32)
const request = (email: unknown) => new Request('https://luckread-w02.internal/api/auth/send-verification-email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.42' },
  body: JSON.stringify({ email }),
})

describe('W02 email verification send budget', () => {
  it('uses keyed per-email edge budgets and durable cooldown without exposing raw email', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    const sessionLimiter = { limit: vi.fn(async () => ({ success: true })) }
    const pool = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ emailKey: 'hmac-sha256:k1:' + 'a'.repeat(64) }] })) }
    const result = await enforceEmailVerificationSendBudget(
      request('Person@example.test'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_REGISTRATION_LIMITER: limiter,
        AUTH_SESSION_WRITE_LIMITER: sessionLimiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: true, allowed: true })
    expect(sessionLimiter.limit).not.toHaveBeenCalled()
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

  it('uses the same recipient-only edge and durable budget for scheduled reminders without inventing an IP', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    const pool = { query: vi.fn(async () => ({ rowCount: 1, rows: [{ emailKey: 'hmac-sha256:k1:' + 'a'.repeat(64) }] })) }
    const result = await enforceScheduledEmailVerificationSendBudget(
      'Person@example.test',
      {
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_REGISTRATION_LIMITER: limiter,
      } as never,
      pool as never,
    )
    expect(result).toEqual({ applicable: true, allowed: true })
    expect(limiter.limit).toHaveBeenCalledOnce()
    const edgeKey = String(limiter.limit.mock.calls[0]?.[0]?.key)
    expect(edgeKey).toMatch(/^auth-email-verification:v1:email:[0-9a-f]{64}$/)
    expect(edgeKey).not.toContain('person@example.test')
    expect(pool.query).toHaveBeenCalledOnce()
    expect(JSON.stringify(pool.query.mock.calls)).not.toContain('person@example.test')
  })

  it('fails closed when the scheduled recipient budget cannot be enforced', async () => {
    const pool = { query: vi.fn() }
    await expect(enforceScheduledEmailVerificationSendBudget(
      'person@example.test',
      { REGISTRATION_FINGERPRINT_KEY_K1: secret } as never,
      pool as never,
    )).rejects.toThrow('EMAIL_VERIFICATION_RATE_LIMITER_UNAVAILABLE')
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('does not write the durable budget after the edge email budget is exhausted', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: false })) }
    const pool = { query: vi.fn() }
    const result = await enforceEmailVerificationSendBudget(
      request('person@example.test'),
      {
        CLOUDFLARE_ENV: 'production',
        REGISTRATION_FINGERPRINT_KEY_K1: secret,
        AUTH_REGISTRATION_LIMITER: limiter,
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
        AUTH_REGISTRATION_LIMITER: limiter,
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
        AUTH_REGISTRATION_LIMITER: limiter,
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
          AUTH_REGISTRATION_LIMITER: limiter,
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
      { CLOUDFLARE_ENV: 'production', AUTH_REGISTRATION_LIMITER: limiter } as never,
      pool as never,
    )).rejects.toThrow('EMAIL_VERIFICATION_BUDGET_SECRET_UNAVAILABLE')
    await expect(enforceEmailVerificationSendBudget(
      new Request('https://luckread-w02.internal/api/auth/send-verification-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'person@example.test' }),
      }),
      { CLOUDFLARE_ENV: 'production', REGISTRATION_FINGERPRINT_KEY_K1: secret, AUTH_REGISTRATION_LIMITER: limiter } as never,
      pool as never,
    )).rejects.toThrow('EMAIL_VERIFICATION_TRUSTED_CLIENT_IP_UNAVAILABLE')
    expect(pool.query).not.toHaveBeenCalled()
  })

})

describe('W02 Better Auth verification-email ingress gate', () => {
  const verificationRequest = () => new Request(
    'https://luckread-w02.internal/api/auth/send-verification-email',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'reader@example.test' }) },
  )

  it('enforces the budget before forwarding an accepted request to Better Auth', async () => {
    const order: string[] = []
    const forward = vi.fn(async () => {
      order.push('better-auth')
      return new Response('provider handled', { status: 200 })
    })
    const enforce = vi.fn(async () => {
      order.push('budget')
      return { applicable: true as const, allowed: true }
    })

    const response = await handleEmailVerificationSendBudgetGate(
      verificationRequest(), enforce, forward,
    )

    expect(response.status).toBe(200)
    expect(order).toEqual(['budget', 'better-auth'])
    expect(enforce).toHaveBeenCalledOnce()
    expect(forward).toHaveBeenCalledOnce()
  })

  it('returns the generic accepted response and never invokes Better Auth when the budget is exhausted', async () => {
    const forward = vi.fn(async () => new Response('must not send', { status: 200 }))
    const response = await handleEmailVerificationSendBudgetGate(
      verificationRequest(),
      async () => ({ applicable: true, allowed: false }),
      forward,
    )

    expect(response.status).toBe(202)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe('')
    expect(forward).not.toHaveBeenCalled()
  })

  it('fails closed and never invokes Better Auth when budget enforcement is unavailable', async () => {
    const forward = vi.fn(async () => new Response('must not send', { status: 200 }))
    const response = await handleEmailVerificationSendBudgetGate(
      verificationRequest(),
      async () => { throw new Error('database detail must not escape') },
      forward,
    )

    expect(response.status).toBe(503)
    expect(response.headers.get('content-type')).toContain('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'https://luckread.com/problems/service-unavailable',
      title: 'Service temporarily unavailable',
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      retryable: true,
      instance: '/api/v1/auth/verification/send',
    })
    expect(forward).not.toHaveBeenCalled()
  })

  it('does not consume the resend budget for unrelated Better Auth endpoints', async () => {
    const request = new Request('https://luckread-w02.internal/api/auth/sign-in/email', { method: 'POST' })
    const enforce = vi.fn(async () => ({ applicable: true as const, allowed: true }))
    const forward = vi.fn(async () => new Response('sign-in handled', { status: 200 }))

    const response = await handleEmailVerificationSendBudgetGate(request, enforce, forward)

    expect(response.status).toBe(200)
    expect(enforce).not.toHaveBeenCalled()
    expect(forward).toHaveBeenCalledOnce()
  })
})

  it('does not consume the resend budget for non-POST requests to the verification endpoint', async () => {
    const request = new Request(
      'https://luckread-w02.internal/api/auth/send-verification-email',
      { method: 'GET' },
    )
    const enforce = vi.fn(async () => ({ applicable: true as const, allowed: true }))
    const forward = vi.fn(async () => new Response('method handled by Better Auth', { status: 405 }))

    const response = await handleEmailVerificationSendBudgetGate(request, enforce, forward)

    expect(response.status).toBe(405)
    expect(enforce).not.toHaveBeenCalled()
    expect(forward).toHaveBeenCalledOnce()
  })
