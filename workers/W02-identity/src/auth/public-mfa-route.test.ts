import { describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { copyAuthHeaders, handlePublicMfaRequest } from './public-mfa-route.js'
import { inspectMfaChallengeSession } from './mfa-challenge-session.js'

const env = {} as IdentityProviderEnv
const origin = 'https://luckread.com'
const auth = (trusted = true) => ({
  isTrustedOrigin: vi.fn(async () => trusted),
  handleRequest: vi.fn(async () => new Response('{}')),
  getSession: vi.fn(async () => null),
}) as unknown as IdentityProvider

describe('W02 public MFA ingress', () => {
  it('preserves application/json when forwarding requests to Better Auth', () => {
    const request = new Request('https://sso.luckread.com/v1/auth/mfa/challenge/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: '000000', method: 'totp' }),
    })
    expect(copyAuthHeaders(request).get('content-type')).toBe('application/json')
  })

  it('normalizes repeated Cookie fields using the RFC cookie-pair delimiter', () => {
    const headers = new Headers()
    headers.append('cookie', 'session=opaque')
    headers.append('cookie', 'two_factor=challenge')
    const request = new Request('https://sso.luckread.com/v1/auth/mfa/challenge/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: '000000', method: 'totp' }),
    })
    expect(request.headers.get('cookie')).toBe('session=opaque, two_factor=challenge')
    expect(copyAuthHeaders(request).get('cookie')).toBe('session=opaque; two_factor=challenge')
  })

  it('recognizes the challenge cookie when Cloudflare joins repeated Cookie fields', async () => {
    const headers = new Headers()
    headers.append('cookie', 'session=stale')
    headers.append('cookie', 'two_factor=challenge')
    const request = new Request('https://sso.luckread.com/v1/auth/mfa/challenge/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({ code: '000000', method: 'totp' }),
    })
    const provider = auth() as IdentityProvider & { getSession: ReturnType<typeof vi.fn> }
    await expect(inspectMfaChallengeSession(request, provider)).resolves.toEqual({ ok: true })
    expect(provider.getSession.mock.calls[0][0].get('cookie')).toBe('session=stale; two_factor=challenge')
  })

  it('allows only trusted origins through credentialed CORS preflight', async () => {
    const provider = auth()
    const request = new Request('https://sso.luckread.com/v1/auth/mfa/enrollment', {
      method: 'OPTIONS',
      headers: { origin },
    })
    const response = await handlePublicMfaRequest(request, env, { auth: provider })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('access-control-allow-headers')).toContain('idempotency-key')
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })

  it('rejects untrusted origins before reaching MFA storage or Better Auth', async () => {
    const provider = auth(false)
    const request = new Request('https://sso.luckread.com/v1/auth/mfa/enrollment', {
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'x'.repeat(20) }),
    })
    const response = await handlePublicMfaRequest(request, env, { auth: provider })
    expect(response.status).toBe(403)
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })
})
