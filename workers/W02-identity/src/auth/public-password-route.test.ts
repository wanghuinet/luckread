import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { handlePublicPasswordRequest } from './public-password-route.js'

const origin = 'https://luckread.com'
const env = {
  AUTH_SESSION_WRITE_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
} as unknown as IdentityProviderEnv

const makeAuth = (response = new Response(null, { status: 200 })) => ({
  isTrustedOrigin: vi.fn(async () => true),
  getSession: vi.fn(async () => ({ user: { id: 'user-1' }, session: { id: 'session-1', expiresAt: new Date() } })),
  handleRequest: vi.fn(async () => response),
}) as unknown as IdentityProvider

describe('W02 public password lifecycle', () => {
  beforeEach(() => vi.clearAllMocks())
  it('maps a bounded reset confirmation DTO to Better Auth without exposing its raw response', async () => {
    const provider = makeAuth()
    const request = new Request('https://sso.luckread.com/v1/auth/password/reset/confirm', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ recoveryToken: 'r'.repeat(32), newPassword: 'n'.repeat(20) }),
    })
    const response = await handlePublicPasswordRequest(request, env, { auth: provider })
    expect(response.status).toBe(204)
    expect(provider.handleRequest).toHaveBeenCalledOnce()
    const upstream = vi.mocked(provider.handleRequest).mock.calls[0][0]
    expect(new URL(upstream.url).pathname).toBe('/api/auth/reset-password')
    expect(await upstream.clone().json()).toEqual({ token: 'r'.repeat(32), newPassword: 'n'.repeat(20) })
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('requires a live W02 session and applies user/IP budgets before password change', async () => {
    const provider = makeAuth()
    const request = new Request('https://sso.luckread.com/v1/auth/password/change', {
      method: 'POST',
      headers: {
        origin,
        authorization: 'Bearer opaque-token',
        'content-type': 'application/json',
        'idempotency-key': 'password-change:operation-1',
      },
      body: JSON.stringify({ currentPassword: 'c'.repeat(20), newPassword: 'n'.repeat(21) }),
    })
    const response = await handlePublicPasswordRequest(request, env, { auth: provider })
    expect(response.status).toBe(204)
    expect(provider.getSession).toHaveBeenCalledOnce()
    expect(env.AUTH_SESSION_WRITE_LIMITER?.limit).toHaveBeenCalledTimes(2)
    const upstream = vi.mocked(provider.handleRequest).mock.calls[0][0]
    expect(new URL(upstream.url).pathname).toBe('/api/auth/change-password')
    expect(await upstream.clone().json()).toEqual({
      currentPassword: 'c'.repeat(20),
      newPassword: 'n'.repeat(21),
      revokeOtherSessions: true,
    })
  })

  it('rejects untrusted origins before calling Better Auth', async () => {
    const provider = makeAuth()
    vi.mocked(provider.isTrustedOrigin).mockResolvedValue(false)
    const request = new Request('https://sso.luckread.com/v1/auth/password/reset/confirm', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: JSON.stringify({ recoveryToken: 'r'.repeat(32), newPassword: 'n'.repeat(20) }),
    })
    const response = await handlePublicPasswordRequest(request, env, { auth: provider })
    expect(response.status).toBe(403)
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })
})
