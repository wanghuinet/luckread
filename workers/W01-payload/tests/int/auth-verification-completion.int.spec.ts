import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCloudflareContext: vi.fn(),
  enforceAuthRateLimit: vi.fn(),
  serviceFetch: vi.fn(),
  TrafficLimitError: class extends Error {},
}))

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.getCloudflareContext,
}))

vi.mock('../../src/auth/traffic-limit.js', () => ({
  enforceAuthRateLimit: mocks.enforceAuthRateLimit,
  TrafficLimitError: mocks.TrafficLimitError,
  rateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}))

import { GET } from '../../src/app/api/v1/auth/verification/complete/route.js'

const token = 'abcdefghijklmnopqrstuvwxyz0123456789'
const request = (url = 'https://luckread.com/api/v1/auth/verification/complete?token=' + token, headers: HeadersInit = {}) =>
  new Request(url, { method: 'GET', headers })

describe('versioned W01 email verification completion API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enforceAuthRateLimit.mockResolvedValue(undefined)
    mocks.serviceFetch.mockResolvedValue(new Response(null, {
      status: 302,
      headers: { location: 'https://luckread.com/login?verified=1' },
    }))
    mocks.getCloudflareContext.mockResolvedValue({
      env: { W02_AUTH: { fetch: mocks.serviceFetch } },
    })
  })

  it('forwards only the one-time token to Better Auth through the W02 Service Binding', async () => {
    const response = await GET(request(undefined, {
      'cf-connecting-ip': '203.0.113.10',
      cookie: 'better-auth.session_token=must-not-forward',
      authorization: 'Bearer must-not-forward',
      'user-agent': 'verification-test',
    }))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://luckread.com/login?verified=1')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.enforceAuthRateLimit).toHaveBeenCalledWith(
      expect.any(Request),
      'AUTH_REGISTER_LIMITER',
      ['ip:203.0.113.10'],
    )
    expect(mocks.serviceFetch).toHaveBeenCalledTimes(1)
    const upstream = mocks.serviceFetch.mock.calls[0]?.[0] as Request
    const upstreamUrl = new URL(upstream.url)
    expect(upstreamUrl.hostname).toBe('luckread-w02.internal')
    expect(upstreamUrl.pathname).toBe('/api/auth/verify-email')
    expect(upstreamUrl.searchParams.get('token')).toBe(token)
    expect(upstreamUrl.searchParams.get('callbackURL')).toBe('https://luckread.com/login?verified=1')
    expect(upstream.headers.get('origin')).toBe('https://luckread.com')
    expect(upstream.headers.get('x-luckread-caller')).toBe('W01')
    expect(upstream.headers.get('x-luckread-correlation-id')).toMatch(/^[0-9a-f-]{36}$/i)
    expect(upstream.headers.has('cookie')).toBe(false)
    expect(upstream.headers.has('authorization')).toBe(false)
  })

  it('rejects missing, malformed or duplicate tokens before W02 is called', async () => {
    for (const url of [
      'https://luckread.com/api/v1/auth/verification/complete',
      'https://luckread.com/api/v1/auth/verification/complete?token=short',
      'https://luckread.com/api/v1/auth/verification/complete?token=' + token + '&token=' + token,
      'https://luckread.com/api/v1/auth/verification/complete?token=bad%20token',
    ]) {
      const response = await GET(request(url))
      expect(response.status).toBe(400)
    }
    expect(mocks.enforceAuthRateLimit).not.toHaveBeenCalled()
    expect(mocks.serviceFetch).not.toHaveBeenCalled()
  })

  it('fails closed when the W02 verification service is unavailable', async () => {
    mocks.getCloudflareContext.mockResolvedValue({ env: {} })
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(mocks.serviceFetch).not.toHaveBeenCalled()
  })

  it('does not permit W02 to redirect a verification link to an external origin', async () => {
    mocks.serviceFetch.mockResolvedValue(new Response(null, {
      status: 302,
      headers: { location: 'https://evil.example/collect' },
    }))
    const response = await GET(request())
    expect(response.status).toBe(502)
    expect(response.headers.get('location')).toBeNull()
  })

  it('normalizes upstream server errors without exposing internal diagnostics', async () => {
    mocks.serviceFetch.mockResolvedValue(new Response('internal details', { status: 500 }))
    const response = await GET(request())
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('internal details')
  })

  it('applies the registration IP limiter to the one-time completion endpoint', async () => {
    mocks.enforceAuthRateLimit.mockRejectedValue(new mocks.TrafficLimitError())
    const response = await GET(request())
    expect(response.status).toBe(429)
    expect(mocks.serviceFetch).not.toHaveBeenCalled()
  })
})
