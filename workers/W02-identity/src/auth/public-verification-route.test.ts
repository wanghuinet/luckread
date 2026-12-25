import { describe, expect, it, vi } from 'vitest'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { handlePublicVerificationCompletion } from './public-verification-route.js'

const env = {} as IdentityProviderEnv

const makeAuth = (response: Response) => ({
  isTrustedOrigin: vi.fn(async () => true),
  handleRequest: vi.fn(async () => response),
}) as unknown as IdentityProvider

describe('W02 public email verification completion', () => {
  it('forwards only the validated single-use token to Better Auth and redirects to the fixed LuckRead page', async () => {
    const provider = makeAuth(new Response(null, {
      status: 302,
      headers: { location: 'https://luckread.com/login?verified=1' },
    }))
    const request = new Request('https://sso.luckread.com/v1/auth/verification/complete?token=' + 'v'.repeat(32), {
      headers: { cookie: 'must-not-forward=1', authorization: 'Bearer must-not-forward' },
    })
    const response = await handlePublicVerificationCompletion(request, env, { auth: provider })
    const upstream = vi.mocked(provider.handleRequest).mock.calls[0][0]
    const url = new URL(upstream.url)

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://luckread.com/login?verified=1')
    expect(url.pathname).toBe('/api/auth/verify-email')
    expect(url.searchParams.get('token')).toBe('v'.repeat(32))
    expect(upstream.headers.has('cookie')).toBe(false)
    expect(upstream.headers.has('authorization')).toBe(false)
  })

  it('rejects missing or duplicate tokens without contacting Better Auth', async () => {
    const provider = makeAuth(new Response(null, { status: 302, headers: { location: 'https://luckread.com/login' } }))
    for (const url of [
      'https://sso.luckread.com/v1/auth/verification/complete',
      'https://sso.luckread.com/v1/auth/verification/complete?token=' + 'v'.repeat(32) + '&token=' + 'x'.repeat(32),
    ]) {
      const response = await handlePublicVerificationCompletion(new Request(url), env, { auth: provider })
      expect(response.status).toBe(400)
    }
    expect(provider.handleRequest).not.toHaveBeenCalled()
  })

  it('rejects upstream redirects outside the canonical LuckRead origin', async () => {
    const provider = makeAuth(new Response(null, {
      status: 302,
      headers: { location: 'https://attacker.example/collect' },
    }))
    const request = new Request('https://sso.luckread.com/v1/auth/verification/complete?token=' + 'v'.repeat(32))
    const response = await handlePublicVerificationCompletion(request, env, { auth: provider })
    expect(response.status).toBe(502)
    expect(response.headers.get('location')).toBeNull()
  })
})
