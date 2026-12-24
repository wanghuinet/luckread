import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  getCloudflareContext: vi.fn(async () => ({ env: mocks.env })),
  enforceAuthRateLimit: vi.fn(async () => undefined),
}))

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.getCloudflareContext,
}))

vi.mock('../../src/auth/traffic-limit.js', () => ({
  enforceAuthRateLimit: mocks.enforceAuthRateLimit,
  TrafficLimitError: class extends Error {},
  rateLimitResponse: vi.fn(() => Response.json({ error: { code: 'RATE_LIMITED' } }, { status: 429 })),
}))

import { POST } from '../../src/app/auth/register/route.js'

const payload = {
  identityType: 'email',
  identity: 'runtime-probe@example.test',
  credential: 'not-a-real-account-credential',
  username: 'runtimeprobe',
  consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: 'TEST-ONLY' },
}

function makeRequest(overrides: { headers?: Record<string, string>; body?: string } = {}) {
  return new Request('https://luckread.com/auth/register', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': 'runtime-probe-key',
      'cf-connecting-ip': '203.0.113.10',
      'cf-ray': 'runtime-probe-ray',
      origin: 'https://luckread.com',
      cookie: 'browser-session=must-not-forward',
      authorization: 'Bearer must-not-forward',
      'x-luckread-caller': 'attacker-supplied-value',
      'x-luckread-transport-version': 'attacker-supplied-value',
      'x-luckread-internal-registration-token': 'operator-secret-must-not-forward',
      'x-captcha-response': 'synthetic-turnstile-token',
      ...(overrides.headers ?? {}),
    },
    body: overrides.body ?? JSON.stringify(payload),
  })
}

describe('W01 → W02 registration ingress runtime boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.env = {
      REGISTRATION_INGRESS_MODE: 'public',
      W02_AUTH: { fetch: vi.fn(async () => Response.json({ userId: 'synthetic-user', accountState: 'PENDING_VERIFICATION' }, { status: 201 })) },
    }
    mocks.enforceAuthRateLimit.mockResolvedValue(undefined)
  })

  it('forwards one bounded request to the internal W02 binding with authoritative caller headers', async () => {
    const service = mocks.env.W02_AUTH as { fetch: ReturnType<typeof vi.fn> }
    const response = await POST(makeRequest())

    expect(response.status).toBe(201)
    await expect(response.json()).resolves.toEqual({ userId: 'synthetic-user', accountState: 'PENDING_VERIFICATION' })
    expect(service.fetch).toHaveBeenCalledTimes(1)

    const forwarded = service.fetch.mock.calls[0][0] as Request
    expect(forwarded.url).toBe('https://luckread-w02.internal/internal/auth/registration/execute')
    expect(forwarded.method).toBe('POST')
    expect(forwarded.headers.get('x-luckread-caller')).toBe('W01')
    expect(forwarded.headers.get('x-luckread-transport-version')).toBe('1.0')
    expect(forwarded.headers.get('idempotency-key')).toBe('runtime-probe-key')
    expect(forwarded.headers.get('cf-connecting-ip')).toBe('203.0.113.10')
    expect(forwarded.headers.get('x-captcha-response')).toBe('synthetic-turnstile-token')
    expect(forwarded.headers.has('cookie')).toBe(false)
    expect(forwarded.headers.has('authorization')).toBe(false)
    expect(forwarded.headers.has('x-luckread-internal-registration-token')).toBe(false)
    expect(await forwarded.text()).toBe(JSON.stringify(payload))
  })

  it('does not call W02 when the public ingress is disabled', async () => {
    mocks.env.REGISTRATION_INGRESS_MODE = 'disabled'
    const service = mocks.env.W02_AUTH as { fetch: ReturnType<typeof vi.fn> }
    const response = await POST(makeRequest())

    expect(response.status).toBe(404)
    expect(service.fetch).not.toHaveBeenCalled()
  })

  it('fails closed when the W02 service binding is missing', async () => {
    delete mocks.env.W02_AUTH
    const response = await POST(makeRequest())

    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } })
  })

  it('maps a W02 transport failure to a bounded retryable service response', async () => {
    const service = mocks.env.W02_AUTH as { fetch: ReturnType<typeof vi.fn> }
    service.fetch.mockRejectedValueOnce(new Error('synthetic transport failure'))
    const response = await POST(makeRequest())

    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('5')
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } })
  })

  it('preserves W02 status and retry-after without forwarding set-cookie or arbitrary headers', async () => {
    const service = mocks.env.W02_AUTH as { fetch: ReturnType<typeof vi.fn> }
    service.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'retry-after': '60',
        'set-cookie': 'must-not-escape=1',
        'x-internal-debug': 'must-not-escape',
      },
    }))
    const response = await POST(makeRequest())

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('60')
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(response.headers.get('x-internal-debug')).toBeNull()
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'RATE_LIMITED' } })
  })

  it('rejects an oversized body before invoking W02', async () => {
    const service = mocks.env.W02_AUTH as { fetch: ReturnType<typeof vi.fn> }
    const response = await POST(makeRequest({ body: JSON.stringify({ payload: 'x'.repeat(9000) }) }))

    expect(response.status).toBe(413)
    expect(service.fetch).not.toHaveBeenCalled()
  })
})
