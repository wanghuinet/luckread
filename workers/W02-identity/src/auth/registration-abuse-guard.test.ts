import { afterEach, describe, expect, it, vi } from 'vitest'
import { enforceRegistrationAbuseGuard } from './registration-abuse-guard.js'

const now = new Date('2026-12-20T12:00:00.000Z')
const baseEnv = {
  CLOUDFLARE_ENV: 'production',
  REGISTRATION_FINGERPRINT_KEY_K1: 'f'.repeat(32),
  TURNSTILE_SECRET_KEY: 't'.repeat(32),
  AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) },
}
const makeRequest = (headers: Record<string, string> = {}) => new Request(
  'https://luckread-w02.internal/internal/auth/registration/execute',
  { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.42', 'x-captcha-response': 'turnstile-token', 'idempotency-key': 'registration-key-1', ...headers } },
)
const validResponse = () => Response.json({
  success: true,
  hostname: 'luckread.com',
  action: 'auth_register',
  challenge_ts: now.toISOString(),
})

afterEach(() => vi.restoreAllMocks())

describe('W02 registration abuse guard', () => {
  it('consumes independent opaque IP, network and email budgets before Siteverify', async () => {
    const env = { ...baseEnv, AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) } }
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => validResponse())
    await expect(enforceRegistrationAbuseGuard(makeRequest(), env as never, 'person@example.test', { fetcher, now: () => now })).resolves.toMatchObject({ outcome: 'ALLOW', policyVersion: 'registration-abuse-2026-12-20.v1', reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'] })
    expect(env.AUTH_REGISTRATION_LIMITER.limit).toHaveBeenCalledTimes(3)
    const keys = env.AUTH_REGISTRATION_LIMITER.limit.mock.calls.map(([input]) => input.key)
    expect(new Set(keys).size).toBe(3)
    expect(keys.every((key) => key.startsWith('auth-register:v1:'))).toBe(true)
    expect(keys.some((key) => key.includes('person@example.test') || key.includes('203.0.113.42'))).toBe(false)
    expect(fetcher).toHaveBeenCalledOnce()
    const siteverifyBody = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as Record<string, unknown>
    expect(siteverifyBody.idempotency_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('accepts Cloudflare official dummy Siteverify response only in explicit test mode', async () => {
    const testEnv = {
      ...baseEnv,
      CLOUDFLARE_ENV: 'development',
      TURNSTILE_TEST_MODE: 'true',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) },
    }
    const fetcher = vi.fn(async () => Response.json({
      success: true,
      hostname: 'example.com',
      challenge_ts: now.toISOString(),
    }))
    await expect(enforceRegistrationAbuseGuard(makeRequest(), testEnv as never, 'person@example.test', {
      fetcher, now: () => now,
    })).resolves.toMatchObject({ outcome: 'ALLOW', reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'] })
  })

  it('rejects unrecognized Turnstile secrets in explicit test mode', async () => {
    const invalidTestEnv = { ...baseEnv, CLOUDFLARE_ENV: 'development', TURNSTILE_TEST_MODE: 'true' }
    await expect(enforceRegistrationAbuseGuard(makeRequest(), invalidTestEnv as never, 'person@example.test', {
      fetcher: vi.fn(async () => Response.json({ success: true, hostname: 'example.com', challenge_ts: now.toISOString() })),
      now: () => now,
    })).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('rejects Cloudflare dummy Siteverify response in production mode', async () => {
    const productionTestKeyEnv = { ...baseEnv, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' }
    await expect(enforceRegistrationAbuseGuard(makeRequest(), productionTestKeyEnv as never, 'person@example.test', {
      fetcher: vi.fn(async () => Response.json({
        success: true,
        hostname: 'example.com',
        challenge_ts: now.toISOString(),
      })),
      now: () => now,
    })).rejects.toMatchObject({ reason: 'challenge' })
  })


  it('rejects failure and already-spent dummy credentials without bypassing Siteverify', async () => {
    for (const secret of [
      '2x0000000000000000000000000000000AA',
      '3x0000000000000000000000000000000AA',
    ]) {
      const testEnv = {
        ...baseEnv,
        CLOUDFLARE_ENV: 'development',
        TURNSTILE_TEST_MODE: 'true',
        TURNSTILE_SECRET_KEY: secret,
      }
      await expect(enforceRegistrationAbuseGuard(makeRequest(), testEnv as never, 'person@example.test', {
        fetcher: vi.fn(async () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] })),
        now: () => now,
      })).rejects.toMatchObject({ reason: 'challenge' })
    }
  })

  it('does not permit dummy mode in production even with a published test secret', async () => {
    const productionTestMode = {
      ...baseEnv,
      TURNSTILE_TEST_MODE: 'true',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    }
    const fetcher = vi.fn(async () => Response.json({ success: true, hostname: 'example.com', challenge_ts: now.toISOString() }))
    await expect(enforceRegistrationAbuseGuard(makeRequest(), productionTestMode as never, 'person@example.test', {
      fetcher, now: () => now,
    })).rejects.toMatchObject({ reason: 'unavailable' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('counts missing challenges against rate budgets before rejecting', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    await expect(enforceRegistrationAbuseGuard(makeRequest({ 'x-captcha-response': '' }), { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter } as never, 'person@example.test', { fetcher: vi.fn(), now: () => now }))
      .rejects.toMatchObject({ reason: 'challenge' })
    expect(limiter.limit).toHaveBeenCalledTimes(3)
  })

  it('rejects a forged token and wrong hostname or action', async () => {
    for (const payload of [
      { success: false, hostname: 'luckread.com', action: 'auth_register', challenge_ts: now.toISOString() },
      { success: true, hostname: 'attacker.example', action: 'auth_register', challenge_ts: now.toISOString() },
      { success: true, hostname: 'luckread.com', action: 'sign-in', challenge_ts: now.toISOString() },
    ]) {
      await expect(enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', {
        fetcher: vi.fn(async () => Response.json(payload)), now: () => now,
      })).rejects.toMatchObject({ reason: 'challenge' })
    }
  })

  it('fails closed when Siteverify is unavailable or returns a malformed payload', async () => {
    await expect(enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', {
      fetcher: vi.fn(async () => { throw new Error('network down') }), now: () => now,
    })).rejects.toMatchObject({ reason: 'unavailable' })
    await expect(enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', {
      fetcher: vi.fn(async () => Response.json(null)), now: () => now,
    })).rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('rejects expired and future challenge timestamps', async () => {
    for (const timestamp of ['2026-12-20T11:54:59.999Z', '2026-12-20T12:00:31.000Z']) {
      await expect(enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', {
        fetcher: vi.fn(async () => Response.json({ success: true, hostname: 'luckread.com', action: 'auth_register', challenge_ts: timestamp })),
        now: () => now,
      })).rejects.toMatchObject({ reason: 'challenge' })
    }
  })

  it('fails closed within a bounded deadline when a rate-limit binding never resolves', async () => {
    let signalStarted!: () => void
    const started = new Promise<void>((resolve) => { signalStarted = resolve })
    const limiter = {
      limit: vi.fn(() => {
        signalStarted()
        return new Promise<{ success: boolean }>(() => {})
      }),
    }
    const pending = enforceRegistrationAbuseGuard(
      makeRequest(),
      { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter } as never,
      'person@example.test',
      { fetcher: vi.fn(), now: () => now, rateLimitTimeoutMs: 10 },
    )
    await started
    await expect(pending).rejects.toMatchObject({
      reason: 'unavailable',
      decision: { reasonCodes: ['REGISTRATION_RATE_LIMITER_TIMEOUT'] },
    })
    expect(limiter.limit).toHaveBeenCalledOnce()
  })

  it('fails closed when a rate budget is exhausted or unavailable', async () => {
    const limited = { ...baseEnv, AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async (_input: { key: string }) => ({ success: false })) } }
    await expect(enforceRegistrationAbuseGuard(makeRequest(), limited as never, 'person@example.test', { fetcher: vi.fn(), now: () => now }))
      .rejects.toMatchObject({ reason: 'limited' })
    const unavailable = { ...baseEnv, AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async (_input: { key: string }) => { throw new Error('offline') }) } }
    await expect(enforceRegistrationAbuseGuard(makeRequest(), unavailable as never, 'person@example.test', { fetcher: vi.fn(), now: () => now }))
      .rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('fails closed when the trusted Cloudflare client IP is missing', async () => {
    await expect(enforceRegistrationAbuseGuard(makeRequest({ 'cf-connecting-ip': '' }), baseEnv as never, 'person@example.test', { fetcher: vi.fn(), now: () => now }))
      .rejects.toMatchObject({ reason: 'unavailable' })
  })

  it('blocks IP rotation when the normalized email budget is exhausted', async () => {
    const seenEmailKeys = new Set<string>()
    const limiter = {
      limit: vi.fn(async ({ key }: { key: string }) => {
        if (key.includes(':email:')) {
          const seen = seenEmailKeys.has(key)
          seenEmailKeys.add(key)
          return { success: !seen }
        }
        return { success: true }
      }),
    }
    const env = { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter }
    const fetcher = vi.fn(async () => validResponse())
    await enforceRegistrationAbuseGuard(makeRequest(), env as never, 'person@example.test', {
      fetcher, now: () => now,
    })
    await expect(enforceRegistrationAbuseGuard(
      makeRequest({ 'cf-connecting-ip': '198.51.100.42' }),
      env as never,
      'person@example.test',
      { fetcher, now: () => now },
    )).rejects.toMatchObject({ reason: 'limited' })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('blocks IP rotation within the same network-prefix budget', async () => {
    const seenNetworkKeys = new Set<string>()
    const limiter = {
      limit: vi.fn(async ({ key }: { key: string }) => {
        if (key.includes(':network:')) {
          const seen = seenNetworkKeys.has(key)
          seenNetworkKeys.add(key)
          return { success: !seen }
        }
        return { success: true }
      }),
    }
    const env = { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter }
    const fetcher = vi.fn(async () => validResponse())
    await enforceRegistrationAbuseGuard(makeRequest(), env as never, 'first@example.test', {
      fetcher, now: () => now,
    })
    await expect(enforceRegistrationAbuseGuard(
      makeRequest({ 'cf-connecting-ip': '203.0.113.99' }),
      env as never,
      'second@example.test',
      { fetcher, now: () => now },
    )).rejects.toMatchObject({ reason: 'limited' })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('uses stable Siteverify idempotency for the same token and a new key for a refreshed token', async () => {
    const bodies: Record<string, unknown>[] = []
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return validResponse()
    })
    await enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', { fetcher, now: () => now })
    await enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', { fetcher, now: () => now })
    await enforceRegistrationAbuseGuard(makeRequest({ 'x-captcha-response': 'refreshed-token' }), baseEnv as never, 'person@example.test', { fetcher, now: () => now })
    expect(bodies[0].idempotency_key).toBe(bodies[1].idempotency_key)
    expect(bodies[0].idempotency_key).not.toBe(bodies[2].idempotency_key)
  })

  it('rejects a replayed Turnstile token when a new registration idempotency key is used', async () => {
    const requestBodies: Record<string, unknown>[] = []
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requestBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return requestBodies.length === 1
        ? validResponse()
        : Response.json({
            success: false,
            hostname: 'luckread.com',
            action: 'auth_register',
            challenge_ts: now.toISOString(),
            'error-codes': ['timeout-or-duplicate'],
          })
    })
    await enforceRegistrationAbuseGuard(makeRequest(), baseEnv as never, 'person@example.test', {
      fetcher, now: () => now,
    })
    await expect(enforceRegistrationAbuseGuard(
      makeRequest({ 'idempotency-key': 'registration-key-2' }),
      baseEnv as never,
      'person@example.test',
      { fetcher, now: () => now },
    )).rejects.toMatchObject({ reason: 'challenge' })
    expect(requestBodies).toHaveLength(2)
    expect(requestBodies[0]?.idempotency_key).not.toBe(requestBodies[1]?.idempotency_key)
  })

  it('does not expose raw email or IP when deriving rate-limit keys', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: true })) }
    await enforceRegistrationAbuseGuard(makeRequest(), { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter } as never, 'private.person@example.test', { fetcher: vi.fn(async () => validResponse()), now: () => now })
    const serialized = JSON.stringify(limiter.limit.mock.calls)
    expect(serialized).not.toContain('private.person@example.test')
    expect(serialized).not.toContain('203.0.113.42')
  })
  it('canonicalizes equivalent IPv4 and IPv6 spellings before deriving IP and network budgets', async () => {
    const limiter = { limit: vi.fn(async (_input: { key: string }) => ({ success: true })) }
    const verifiedRemoteIps: unknown[] = []
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      verifiedRemoteIps.push((JSON.parse(String(init?.body)) as Record<string, unknown>).remoteip)
      return validResponse()
    })
    const env = { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter }

    await enforceRegistrationAbuseGuard(makeRequest({ 'cf-connecting-ip': '203.000.113.042' }), env as never, 'one@example.test', { fetcher, now: () => now })
    const firstIpv4Keys = limiter.limit.mock.calls.slice(0, 2).map(([input]) => input.key)
    await enforceRegistrationAbuseGuard(makeRequest({ 'cf-connecting-ip': '203.0.113.42' }), env as never, 'two@example.test', { fetcher, now: () => now })
    const secondIpv4Keys = limiter.limit.mock.calls.slice(3, 5).map(([input]) => input.key)
    expect(secondIpv4Keys).toEqual(firstIpv4Keys)
    expect(verifiedRemoteIps.slice(0, 2)).toEqual(['203.0.113.42', '203.0.113.42'])

    await enforceRegistrationAbuseGuard(makeRequest({ 'cf-connecting-ip': '2001:0db8:0000:0000:0000:0000:0000:0042' }), env as never, 'three@example.test', { fetcher, now: () => now })
    const firstIpv6Keys = limiter.limit.mock.calls.slice(6, 8).map(([input]) => input.key)
    await enforceRegistrationAbuseGuard(makeRequest({ 'cf-connecting-ip': '2001:db8::42' }), env as never, 'four@example.test', { fetcher, now: () => now })
    const secondIpv6Keys = limiter.limit.mock.calls.slice(9, 11).map(([input]) => input.key)
    expect(secondIpv6Keys).toEqual(firstIpv6Keys)
    expect(verifiedRemoteIps.slice(2)).toEqual(['2001:db8:0:0:0:0:0:42', '2001:db8:0:0:0:0:0:42'])
  })

  it('rejects malformed IPv4-mapped and scoped IPv6 client addresses before Siteverify', async () => {
    const fetcher = vi.fn(async () => validResponse())
    for (const clientIp of ['::ffff:999.1.1.1', 'fe80::1%eth0']) {
      await expect(enforceRegistrationAbuseGuard(
        makeRequest({ 'cf-connecting-ip': clientIp }),
        baseEnv as never,
        'person@example.test',
        { fetcher, now: () => now },
      )).rejects.toMatchObject({ reason: 'unavailable' })
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('blocks IPv6 address rotation inside the same /64 network budget', async () => {
    let networkSeen = false
    const limiter = {
      limit: vi.fn(async ({ key }: { key: string }) => {
        if (key.includes(':network:')) {
          const allowed = !networkSeen
          networkSeen = true
          return { success: allowed }
        }
        return { success: true }
      }),
    }
    const env = { ...baseEnv, AUTH_REGISTRATION_LIMITER: limiter }
    const fetcher = vi.fn(async () => validResponse())
    await enforceRegistrationAbuseGuard(
      makeRequest({ 'cf-connecting-ip': '2001:db8:1:2::1' }),
      env as never,
      'first@example.test',
      { fetcher, now: () => now },
    )
    await expect(enforceRegistrationAbuseGuard(
      makeRequest({ 'cf-connecting-ip': '2001:db8:1:2::abcd' }),
      env as never,
      'second@example.test',
      { fetcher, now: () => now },
    )).rejects.toMatchObject({ reason: 'limited' })
    expect(fetcher).toHaveBeenCalledOnce()
  })

})
