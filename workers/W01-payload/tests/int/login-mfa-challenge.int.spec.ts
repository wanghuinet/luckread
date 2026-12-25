import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IdentityProvider } from '../../../W02-identity/src/auth/identity-provider-contract.js'
import { handlePublicLoginRequest } from '../../../W02-identity/src/auth/public-login-route.js'

const mocks = vi.hoisted(() => ({
  isTrustedOrigin: vi.fn(),
  handleRequest: vi.fn(),
}))
const provider = {
  isTrustedOrigin: mocks.isTrustedOrigin,
  handleRequest: mocks.handleRequest,
} as unknown as IdentityProvider

const request = () => new Request('https://sso.luckread.com/v1/auth/login', {
  method: 'POST',
  headers: {
    origin: 'https://luckread.com',
    'content-type': 'application/json',
    'cf-connecting-ip': '203.0.113.10',
  },
  body: JSON.stringify({ identity: 'user@example.com', credential: 'x'.repeat(24) }),
})

describe('W02 public login MFA challenge contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isTrustedOrigin.mockResolvedValue(true)
    mocks.handleRequest.mockResolvedValue(new Response(JSON.stringify({
      twoFactorRedirect: true,
      twoFactorMethods: ['totp'],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'set-cookie': 'better-auth.two_factor=signed-challenge; HttpOnly; Secure; SameSite=Lax' },
    }))
  })

  it('returns HTTP 202 with a signed challenge cookie and no session token', async () => {
    const response = await handlePublicLoginRequest(request(), provider)
    expect(response.status).toBe(202)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('set-cookie')).toContain('two_factor=signed-challenge')
    expect(response.headers.get('X-LuckRead-Session-Token')).toBeNull()
    await expect(response.json()).resolves.toMatchObject({
      data: { challengeRequired: true, methods: ['totp', 'recovery_code'] },
    })
  })

  it('fails closed if Better Auth says MFA challenge but does not issue its signed cookie', async () => {
    mocks.handleRequest.mockResolvedValueOnce(new Response(JSON.stringify({
      twoFactorRedirect: true,
      twoFactorMethods: ['totp'],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    const response = await handlePublicLoginRequest(request(), provider)
    expect(response.status).toBe(502)
    expect(response.headers.get('X-LuckRead-Session-Token')).toBeNull()
  })
})
