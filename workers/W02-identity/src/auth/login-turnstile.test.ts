import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifyLoginTurnstile } from './login-turnstile.js'

const now = new Date('2026-12-21T12:00:00.000Z')
const env = {
  CLOUDFLARE_ENV: 'production',
  TURNSTILE_SECRET_KEY: 't'.repeat(32),
  REGISTRATION_FINGERPRINT_KEY_K1: 'k'.repeat(32),
}
const headers = (values: Record<string, string> = {}) => new Headers({
  'cf-connecting-ip': '203.0.113.42',
  'x-captcha-response': 'one-time-token',
  ...values,
})
const valid = () => Response.json({
  success: true,
  hostname: 'luckread.com',
  action: 'auth_login',
  challenge_ts: now.toISOString(),
})

afterEach(() => vi.restoreAllMocks())

describe('login Turnstile verification', () => {
  it('accepts only a fresh login-action token for an exact trusted hostname', async () => {
    await expect(verifyLoginTurnstile(headers(), env, {
      fetcher: vi.fn(async () => valid()),
      now: () => now,
    })).resolves.toEqual({ ok: true })
  })


  it('accepts Cloudflare official dummy response only in explicit test mode', async () => {
    const testEnv = { ...env, CLOUDFLARE_ENV: 'development', TURNSTILE_TEST_MODE: 'true', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' }
    const testResponse = Response.json({
      success: true,
      hostname: 'example.com',
      challenge_ts: now.toISOString(),
    })
    await expect(verifyLoginTurnstile(headers(), testEnv, {
      fetcher: vi.fn(async () => testResponse),
      now: () => now,
    })).resolves.toEqual({ ok: true })
  })

  it('rejects unrecognized secrets in explicit test mode', async () => {
    await expect(verifyLoginTurnstile(headers(), { ...env, CLOUDFLARE_ENV: 'development', TURNSTILE_TEST_MODE: 'true' }, {
      fetcher: vi.fn(async () => Response.json({ success: true, hostname: 'example.com', challenge_ts: now.toISOString() })),
      now: () => now,
    })).resolves.toEqual({ ok: false, reason: 'unavailable' })
  })

  it('never accepts Cloudflare dummy response in production mode', async () => {
    const testResponse = Response.json({ success: true, hostname: 'example.com', challenge_ts: now.toISOString() })
    await expect(verifyLoginTurnstile(headers(), {
      ...env,
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    }, {
      fetcher: vi.fn(async () => testResponse),
      now: () => now,
    })).resolves.toEqual({ ok: false, reason: 'rejected' })
  })


  it('rejects failure and already-spent dummy credentials without bypassing Siteverify', async () => {
    for (const secret of [
      '2x0000000000000000000000000000000AA',
      '3x0000000000000000000000000000000AA',
    ]) {
      const testEnv = { ...env, CLOUDFLARE_ENV: 'development', TURNSTILE_TEST_MODE: 'true', TURNSTILE_SECRET_KEY: secret }
      await expect(verifyLoginTurnstile(headers(), testEnv, {
        fetcher: vi.fn(async () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] })),
        now: () => now,
      })).resolves.toEqual({ ok: false, reason: 'rejected' })
    }
  })

  it('does not permit dummy mode in production even with a published test secret', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true, hostname: 'example.com', challenge_ts: now.toISOString() }))
    await expect(verifyLoginTurnstile(headers(), {
      ...env,
      CLOUDFLARE_ENV: 'production',
      TURNSTILE_TEST_MODE: 'true',
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    }, { fetcher, now: () => now })).resolves.toEqual({ ok: false, reason: 'unavailable' })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('rejects missing, expired, future, wrong-action and wrong-host tokens', async () => {
    await expect(verifyLoginTurnstile(headers({ 'x-captcha-response': '' }), env)).resolves.toEqual({ ok: false, reason: 'missing' })
    const invalid = [
      { success: true, hostname: 'luckread.com', action: 'auth_login', challenge_ts: '2026-12-21T11:54:59.999Z' },
      { success: true, hostname: 'luckread.com', action: 'auth_login', challenge_ts: '2026-12-21T12:00:31.000Z' },
      { success: true, hostname: 'luckread.com', action: 'auth_register', challenge_ts: now.toISOString() },
      { success: true, hostname: 'attacker.example', action: 'auth_login', challenge_ts: now.toISOString() },
      { success: false, hostname: 'luckread.com', action: 'auth_login', challenge_ts: now.toISOString() },
    ]
    for (const payload of invalid) {
      await expect(verifyLoginTurnstile(headers(), env, {
        fetcher: vi.fn(async () => Response.json(payload)),
        now: () => now,
      })).resolves.toEqual({ ok: false, reason: 'rejected' })
    }
  })

  it('fails closed on missing secrets, invalid ingress metadata and provider outage', async () => {
    await expect(verifyLoginTurnstile(headers(), { ...env, TURNSTILE_SECRET_KEY: '' })).resolves.toEqual({ ok: false, reason: 'unavailable' })
    await expect(verifyLoginTurnstile(headers({ 'cf-connecting-ip': '' }), env)).resolves.toEqual({ ok: false, reason: 'unavailable' })
    await expect(verifyLoginTurnstile(headers(), env, {
      fetcher: vi.fn(async () => { throw new Error('provider offline') }),
      now: () => now,
    })).resolves.toEqual({ ok: false, reason: 'unavailable' })
  })

  it('rejects a replayed single-use token even when the client repeats the same token', async () => {
    let calls = 0
    const fetcher = vi.fn<typeof fetch>(async (_input, _init) => {
      calls += 1
      return calls === 1
        ? valid()
        : Response.json({
            success: false,
            hostname: 'luckread.com',
            action: 'auth_login',
            challenge_ts: now.toISOString(),
            'error-codes': ['timeout-or-duplicate'],
          })
    })
    await expect(verifyLoginTurnstile(headers(), env, { fetcher, now: () => now }))
      .resolves.toEqual({ ok: true })
    await expect(verifyLoginTurnstile(headers(), env, { fetcher, now: () => now }))
      .resolves.toEqual({ ok: false, reason: 'rejected' })
    const firstBody = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as Record<string, unknown>
    const secondBody = JSON.parse(String(fetcher.mock.calls[1][1]?.body)) as Record<string, unknown>
    expect(firstBody.idempotency_key).not.toBe(secondBody.idempotency_key)
  })

  it('uses a fresh opaque Siteverify idempotency key for every request to prevent cached replay success', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, _init) => valid())
    await verifyLoginTurnstile(headers(), env, { fetcher, now: () => now })
    await verifyLoginTurnstile(headers(), env, { fetcher, now: () => now })
    const first = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as Record<string, unknown>
    const second = JSON.parse(String(fetcher.mock.calls[1][1]?.body)) as Record<string, unknown>
    expect(first.idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(second.idempotency_key).toMatch(/^[0-9a-f-]{36}$/)
    expect(first.idempotency_key).not.toBe(second.idempotency_key)
    expect(JSON.stringify([first, second])).not.toContain('person@example.com')
  })
})
