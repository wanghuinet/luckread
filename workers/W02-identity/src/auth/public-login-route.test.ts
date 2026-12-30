import { describe, expect, it, vi } from 'vitest'
import { handlePublicLoginRequest } from './public-login-route.js'

const user = { id: 'user-123', email: 'reader@example.com', emailVerified: true, name: 'Reader', image: null }
const trusted = (origin: string) => origin === 'https://luckread.com'

function provider(response: Response) {
  const forwardedRequests: Request[] = []
  return {
    forwardedRequests,
    handleRequest: vi.fn(async (request: Request) => {
      forwardedRequests.push(request)
      return response
    }),
    isTrustedOrigin: vi.fn(async (origin: string) => trusted(origin)),
    getSession: vi.fn(),
    verifyPassword: vi.fn(async () => undefined),
    getSessionTokenCookieName: vi.fn(),
  }
}

function loginRequest(overrides: { origin?: string; body?: string; headers?: Record<string, string> } = {}) {
  return new Request('https://sso.luckread.com/v1/auth/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(overrides.origin ? { origin: overrides.origin } : {}),
      'cf-connecting-ip': '203.0.113.10',
      ...(overrides.headers ?? {}),
    },
    body: overrides.body ?? JSON.stringify({ identity: ' Reader@Example.com ', credential: 'test-password' }),
  })
}

describe('W02 public login ingress', () => {
  it('normalizes the login DTO and returns only the stable user/session contract', async () => {
    const upstream = new Response(JSON.stringify({ user, session: { id: 'session-1', token: 'raw-token' } }), {
      status: 200,
      headers: { 'set-auth-token': 'signed-session-token', 'set-cookie': 'luckread.session=opaque; Domain=.luckread.com; HttpOnly; Secure' },
    })
    const auth = provider(upstream)
    const response = await handlePublicLoginRequest(loginRequest({ origin: 'https://luckread.com' }), auth)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-luckread-session-token')).toBe('signed-session-token')
    expect(response.headers.get('access-control-allow-credentials')).toBe('true')
    expect(response.headers.get('set-cookie')).toContain('luckread.session=opaque')
    const payload = await response.json() as { data: { user: typeof user } }
    expect(payload.data.user).toEqual(user)
    expect(JSON.stringify(payload)).not.toContain('raw-token')
    expect(auth.handleRequest).toHaveBeenCalledOnce()
    const forwarded = auth.forwardedRequests[0]
    expect(forwarded.url).toBe('https://luckread-w02.internal/api/auth/sign-in/email')
    expect(await forwarded.json()).toEqual({ email: 'reader@example.com', password: 'test-password', rememberMe: true })
    expect(forwarded.headers.get('cf-connecting-ip')).toBe('203.0.113.10')
  })

  it('rejects an untrusted browser origin before calling Better Auth', async () => {
    const auth = provider(new Response('{}', { status: 200 }))
    const response = await handlePublicLoginRequest(loginRequest({ origin: 'https://attacker.example' }), auth)
    expect(response.status).toBe(403)
    expect(auth.handleRequest).not.toHaveBeenCalled()
  })

  it('requires a signed Better Auth two-factor challenge cookie before returning a challenge DTO', async () => {
    const auth = provider(new Response(JSON.stringify({ twoFactorRedirect: true, twoFactorMethods: ['totp'] }), {
      status: 200,
      headers: { 'set-cookie': 'better-auth.two_factor=challenge; HttpOnly; Secure' },
    }))
    const response = await handlePublicLoginRequest(loginRequest(), auth)
    expect(response.status).toBe(202)
    await expect(response.json()).resolves.toMatchObject({ data: { challengeRequired: true, methods: ['totp', 'recovery_code'] } })
    expect(response.headers.get('set-cookie')).toContain('two_factor')
    expect(response.headers.get('x-luckread-session-token')).toBeNull()
  })

  it('maps unverified accounts and invalid credentials to stable public errors', async () => {
    const unverified = provider(Response.json({ code: 'EMAIL_NOT_VERIFIED' }, { status: 403 }))
    expect((await handlePublicLoginRequest(loginRequest(), unverified)).status).toBe(403)
    const invalid = provider(Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 }))
    const response = await handlePublicLoginRequest(loginRequest(), invalid)
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toMatchObject({ error: { code: 'UNAUTHENTICATED' } })
  })

  it('rejects oversized login bodies before invoking Better Auth', async () => {
    const auth = provider(new Response('{}', { status: 200 }))
    const response = await handlePublicLoginRequest(loginRequest({ body: JSON.stringify({ identity: 'a@example.com', credential: 'x'.repeat(5000) }) }), auth)
    expect(response.status).toBe(422)
    expect(auth.handleRequest).not.toHaveBeenCalled()
  })
})
