import { describe, expect, it, vi } from 'vitest'
import { handleSumsubBuyerVerificationSessionRequest } from './sumsub-verification-session-http-runtime.js'

const env = {
  SUMSUB_APP_TOKEN: 'app-token',
  SUMSUB_SECRET_KEY: 'secret',
  SUMSUB_VERIFICATION_LEVEL: 'buyer-address-proof',
  SUMSUB_ENVIRONMENT: 'sandbox',
}

function request(headers: Record<string, string> = {}, pathname = '/internal/buyer-jurisdiction/verification-session', method = 'POST') {
  return new Request('https://w07.internal' + pathname, {
    method,
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Correlation-Id': 'corr-123',
      'X-LuckRead-Principal-User-Id': 'buyer-123',
      ...headers,
    },
  })
}

describe('W07 Sumsub buyer verification session HTTP runtime', () => {
  it('creates a short-lived token for the W01-authenticated principal', async () => {
    const provider = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body.userId).toBe('buyer-123')
      expect(body.levelName).toBe('buyer-address-proof')
      return Response.json({ token: 'sdk-token', userId: 'buyer-123' })
    })
    const response = await handleSumsubBuyerVerificationSessionRequest(request(), env, provider)
    expect(response?.status).toBe(200)
    await expect(response?.json()).resolves.toMatchObject({
      data: { token: 'sdk-token', expiresInSeconds: 600 },
    })
    expect(response?.headers.get('cache-control')).toBe('no-store')
  })

  it('rejects browser credentials and invalid W01 transport', async () => {
    const provider = vi.fn()
    const browserCredential = await handleSumsubBuyerVerificationSessionRequest(
      request({ Cookie: 'session=secret' }), env, provider,
    )
    expect(browserCredential?.status).toBe(403)
    const invalidCaller = await handleSumsubBuyerVerificationSessionRequest(
      request({ 'X-LuckRead-Caller': 'browser' }), env, provider,
    )
    expect(invalidCaller?.status).toBe(403)
    expect(provider).not.toHaveBeenCalled()
  })

  it('fails closed when Sumsub configuration is missing or provider binds another user', async () => {
    const missingConfig = await handleSumsubBuyerVerificationSessionRequest(request(), {}, vi.fn())
    expect(missingConfig?.status).toBe(503)
    const mismatchedApplicant = await handleSumsubBuyerVerificationSessionRequest(
      request(), env, vi.fn(async () => Response.json({ token: 'wrong-user-token', userId: 'buyer-456' })),
    )
    expect(mismatchedApplicant?.status).toBe(502)
  })

  it('does not handle unrelated paths and rejects non-POST methods', async () => {
    expect(await handleSumsubBuyerVerificationSessionRequest(request({}, '/internal/other'), env)).toBeNull()
    const method = await handleSumsubBuyerVerificationSessionRequest(request({}, undefined, 'GET'), env)
    expect(method?.status).toBe(405)
  })
})
