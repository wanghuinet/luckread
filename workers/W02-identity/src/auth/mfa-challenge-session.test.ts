import { describe, expect, it, vi } from 'vitest'
import type { IdentityProvider } from './identity-provider-contract.js'
import { inspectMfaChallengeSession } from './mfa-challenge-session.js'

const request = (cookie: string, authorization?: string) => new Request('https://sso.luckread.com/v1/auth/mfa/challenge/verify', {
  method: 'POST',
  headers: { cookie, ...(authorization ? { authorization } : {}) },
})
const provider = (getSession: IdentityProvider['getSession']) => ({
  getSession: vi.fn(getSession),
} as unknown as IdentityProvider)

describe('AUTH-007 MFA challenge session binding', () => {
  it('accepts a valid signed challenge when the browser also carries a stale session cookie', async () => {
    const auth = provider(async () => null)
    const result = await inspectMfaChallengeSession(request(
      'better-auth.two_factor=signed-challenge; better-auth.session_token=expired-session',
    ), auth)
    expect(result).toEqual({ ok: true })
    expect(auth.getSession).toHaveBeenCalledWith(expect.any(Headers), { fresh: true })
  })

  it('rejects a challenge request when a live authenticated session is present', async () => {
    const auth = provider(async () => ({
      user: { id: 'user-123' },
      session: { id: 'session-123', expiresAt: new Date('2030-01-01T00:00:00.000Z') },
    }))
    const result = await inspectMfaChallengeSession(request(
      'better-auth.two_factor=signed-challenge; better-auth.session_token=live-session',
    ), auth)
    expect(result).toEqual({ ok: false, reason: 'authenticated_session_present' })
  })

  it('fails closed when the session authority cannot be reached', async () => {
    const auth = provider(async () => { throw new Error('session store unavailable') })
    const result = await inspectMfaChallengeSession(request('better-auth.two_factor=signed-challenge'), auth)
    expect(result).toEqual({ ok: false, reason: 'session_lookup_unavailable' })
  })

  it('rejects missing challenge cookies without performing a session lookup', async () => {
    const auth = provider(async () => null)
    const result = await inspectMfaChallengeSession(request('better-auth.session_token=expired-session'), auth)
    expect(result).toEqual({ ok: false, reason: 'challenge_cookie_missing' })
    expect(auth.getSession).not.toHaveBeenCalled()
  })

  it('rejects bearer credentials on the browser challenge endpoint', async () => {
    const auth = provider(async () => null)
    const result = await inspectMfaChallengeSession(request(
      'better-auth.two_factor=signed-challenge', 'Bearer opaque-token',
    ), auth)
    expect(result).toEqual({ ok: false, reason: 'bearer_credential_present' })
    expect(auth.getSession).not.toHaveBeenCalled()
  })
})