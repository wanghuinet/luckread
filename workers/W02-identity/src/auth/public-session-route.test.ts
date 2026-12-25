import { describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { handlePublicSessionRequest } from './public-session-route.js'

const env = {} as IdentityProviderEnv
const trustedOrigin = 'https://luckread.com'

const auth = (response: Response, trusted = true) => ({
  isTrustedOrigin: vi.fn(async () => trusted),
  handleRequest: vi.fn(async () => response),
}) as unknown as IdentityProvider

describe('W02 public session ingress', () => {
  it('returns only the whitelisted current-session and user fields', async () => {
    const provider = auth(new Response(JSON.stringify({
      session: { id: 'session-1', expiresAt: '2027-01-01T00:00:00.000Z', token: 'must-not-leak' },
      user: { id: 'user-1', email: 'reader@example.com', emailVerified: true, name: 'Reader', image: null, password: 'must-not-leak' },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'set-auth-token': 'opaque-session-token' },
    }))
    const request = new Request('https://sso.luckread.com/v1/auth/session', {
      headers: { origin: trustedOrigin, authorization: 'Bearer opaque-session-token' },
    })

    const response = await handlePublicSessionRequest(request, env, { auth: provider })
    const payload = await response.json() as Record<string, any>

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('access-control-allow-origin')).toBe(trustedOrigin)
    expect(response.headers.get('X-LuckRead-Session-Token')).toBe('opaque-session-token')
    expect(payload.data.session).toEqual({ id: 'session-1', expiresAt: '2027-01-01T00:00:00.000Z' })
    expect(payload.data.user).toEqual({
      id: 'user-1', email: 'reader@example.com', name: 'Reader', emailVerified: true, image: null,
    })
    expect(JSON.stringify(payload)).not.toContain('must-not-leak')
  })

  it('rejects an untrusted browser origin before calling Better Auth', async () => {
    const provider = auth(new Response('{}'), false)
    const request = new Request('https://sso.luckread.com/v1/auth/session', {
      headers: { origin: 'https://attacker.example' },
    })

    const response = await handlePublicSessionRequest(request, env, { auth: provider })
    expect(response.status).toBe(403)
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })

  it('answers trusted CORS preflight without invoking session storage', async () => {
    const provider = auth(new Response('{}'))
    const request = new Request('https://sso.luckread.com/v1/auth/sessions', {
      method: 'OPTIONS',
      headers: { origin: trustedOrigin },
    })

    const response = await handlePublicSessionRequest(request, env, { auth: provider })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-methods')).toContain('DELETE')
    expect(response.headers.get('access-control-allow-headers')).toContain('authorization')
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })
})
