import { describe, expect, it, vi } from 'vitest'
import { createSumsubBuyerVerificationSession, SumsubAccessTokenError } from './sumsub-access-token.js'

describe('Sumsub buyer verification access token', () => {
  const env = { SUMSUB_APP_TOKEN: 'app-token', SUMSUB_SECRET_KEY: 'secret', SUMSUB_VERIFICATION_LEVEL: 'buyer-address-proof', SUMSUB_ENVIRONMENT: 'sandbox' }

  it('signs the exact SDK access-token request and binds the authenticated buyer', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      expect(body).toEqual({ ttlInSecs: 600, userId: 'user-123', levelName: 'buyer-address-proof' })
      const headers = new Headers(init?.headers)
      expect(headers.get('X-App-Token')).toBe('app-token')
      expect(headers.get('X-App-Access-Sig')).toMatch(/^[a-f0-9]{64}$/)
      expect(headers.get('X-App-Access-Ts')).toMatch(/^\d+$/)
      return Response.json({ token: 'short-lived-sdk-token', userId: 'user-123' })
    })
    await expect(createSumsubBuyerVerificationSession('user-123', env, fetcher))
      .resolves.toEqual({ token: 'short-lived-sdk-token', expiresInSeconds: 600 })
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('fails closed when provider credentials or verification level are missing', async () => {
    await expect(createSumsubBuyerVerificationSession('user-123', {}, vi.fn()))
      .rejects.toBeInstanceOf(SumsubAccessTokenError)
  })

  it('refuses production credentials until the production gate is explicitly admitted', async () => {
    await expect(createSumsubBuyerVerificationSession('user-123', {
      ...env, SUMSUB_ENVIRONMENT: 'production',
    }, vi.fn())).rejects.toMatchObject({ code: 'CONFIGURATION_MISSING' })
  })

  it('does not return a token if provider responds for a different applicant', async () => {
    await expect(createSumsubBuyerVerificationSession('user-123', env, vi.fn(async () =>
      Response.json({ token: 'wrong-user-token', userId: 'user-456' }),
    ))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
  })

  it('rejects provider tokens larger than Sumsub SDK limits', async () => {
    await expect(createSumsubBuyerVerificationSession('user-123', env, vi.fn(async () =>
      Response.json({ token: 'x'.repeat(1025), userId: 'user-123' }),
    ))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
  })

  it('rejects provider failures and invalid principals', async () => {
    await expect(createSumsubBuyerVerificationSession('user-123', env, vi.fn(async () =>
      new Response(null, { status: 500 }),
    ))).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
    await expect(createSumsubBuyerVerificationSession(' user-123 ', env, vi.fn()))
      .rejects.toMatchObject({ code: 'INVALID_PRINCIPAL' })
  })
})
