import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IdentityProviderEnv, RateLimitBinding } from './identity-provider-contract.js'
import { createBetterAuthRateLimitStorage } from './better-auth-rate-limit-storage.js'

function binding(success = true): RateLimitBinding {
  return { limit: vi.fn(async () => ({ success })) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('Better Auth Cloudflare rate-limit storage', () => {
  it('uses the write binding and a namespaced per-IP/per-path key for sign-in', async () => {
    const write = binding()
    const read = binding()
    const storage = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: write,
      AUTH_SESSION_READ_LIMITER: read,
    } as IdentityProviderEnv)

    await expect(storage.consume('203.0.113.8|/sign-in/email', { window: 10, max: 3 }))
      .resolves.toEqual({ allowed: true, retryAfter: null })
    expect(write.limit).toHaveBeenCalledWith({
      key: 'better-auth-rate-limit:v1:203.0.113.8|/sign-in/email',
    })
    expect(read.limit).not.toHaveBeenCalled()
  })

  it('uses the read binding for session and account reads', async () => {
    const write = binding()
    const read = binding()
    const storage = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: write,
      AUTH_SESSION_READ_LIMITER: read,
    } as IdentityProviderEnv)

    await expect(storage.consume('203.0.113.8|/get-session', { window: 10, max: 100 }))
      .resolves.toEqual({ allowed: true, retryAfter: null })
    expect(read.limit).toHaveBeenCalledOnce()
    expect(write.limit).not.toHaveBeenCalled()
  })

  it('enforces Better Auth rolling-window maxima in addition to the edge binding', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'))
    const write = binding()
    const storage = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: write,
    } as IdentityProviderEnv)
    const key = '203.0.113.9|/sign-in/email'
    const rule = { window: 10, max: 2 }

    await expect(storage.consume(key, rule)).resolves.toMatchObject({ allowed: true })
    vi.advanceTimersByTime(1_000)
    await expect(storage.consume(key, rule)).resolves.toMatchObject({ allowed: true })
    vi.advanceTimersByTime(1_000)
    await expect(storage.consume(key, rule)).resolves.toMatchObject({
      allowed: false,
      retryAfter: 9,
    })
    expect(write.limit).toHaveBeenCalledTimes(3)
  })

  it('fails closed when the required Cloudflare binding is missing, denies, or errors', async () => {
    const missing = createBetterAuthRateLimitStorage({} as IdentityProviderEnv)
    await expect(missing.consume('203.0.113.1|/sign-in/email', { window: 10, max: 3 }))
      .resolves.toEqual({ allowed: false, retryAfter: 60 })

    const denied = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: binding(false),
    } as IdentityProviderEnv)
    await expect(denied.consume('203.0.113.1|/sign-in/email', { window: 10, max: 3 }))
      .resolves.toEqual({ allowed: false, retryAfter: 60 })

    const throwing: RateLimitBinding = {
      limit: vi.fn(async () => { throw new Error('private binding failure') }),
    }
    const unavailable = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: throwing,
    } as IdentityProviderEnv)
    await expect(unavailable.consume('203.0.113.1|/sign-in/email', { window: 10, max: 3 }))
      .resolves.toEqual({ allowed: false, retryAfter: 60 })
  })

  it('keeps separate endpoint keys and uses write limits for unknown paths', async () => {
    const write = binding()
    const read = binding()
    const storage = createBetterAuthRateLimitStorage({
      AUTH_SESSION_WRITE_LIMITER: write,
      AUTH_SESSION_READ_LIMITER: read,
    } as IdentityProviderEnv)

    await storage.consume('203.0.113.1|/sign-in/email', { window: 10, max: 3 })
    await storage.consume('203.0.113.1|/reset-password', { window: 60, max: 3 })
    await storage.consume('203.0.113.1|/custom-auth-endpoint', { window: 60, max: 3 })

    expect(write.limit).toHaveBeenCalledTimes(3)
    expect(read.limit).not.toHaveBeenCalled()
  })
})
