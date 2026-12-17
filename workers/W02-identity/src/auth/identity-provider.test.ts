import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handler: vi.fn(),
  getSession: vi.fn(),
  context: Promise.resolve({
    authCookies: { sessionToken: { name: 'better-auth.session_token' } },
    isTrustedOrigin: vi.fn((origin: string, options: { allowRelativePaths: boolean }) =>
      options.allowRelativePaths === false && origin === 'https://luckread.com'),
  }),
}))

vi.mock('./better-auth.js', () => ({
  createLuckReadAuth: () => ({
    handler: mocks.handler,
    api: { getSession: mocks.getSession },
    $context: mocks.context,
  }),
}))

import { createIdentityProvider } from './identity-provider.js'

describe('LuckRead identity provider port', () => {
  beforeEach(() => vi.clearAllMocks())

  it('forwards requests without exposing the upstream provider object', async () => {
    const expected = new Response('ok')
    mocks.handler.mockResolvedValue(expected)
    const provider = createIdentityProvider({})
    await expect(provider.handleRequest(new Request('https://luckread.com/api/auth/sign-in/email'))).resolves.toBe(expected)
    expect(mocks.handler).toHaveBeenCalledTimes(1)
    expect('api' in provider).toBe(false)
    expect('$context' in provider).toBe(false)
  })

  it('maps ordinary and fresh session reads to stable LuckRead options', async () => {
    const session = { user: { id: 'user-1' }, session: { id: 'session-1', expiresAt: new Date() } }
    mocks.getSession.mockResolvedValue(session)
    const provider = createIdentityProvider({})
    await expect(provider.getSession(new Headers())).resolves.toEqual(session)
    await expect(provider.getSession(new Headers(), { fresh: true })).resolves.toEqual(session)
    expect(mocks.getSession).toHaveBeenNthCalledWith(1, { headers: expect.any(Headers), query: {} })
    expect(mocks.getSession).toHaveBeenNthCalledWith(2, {
      headers: expect.any(Headers),
      query: { disableCookieCache: true, disableRefresh: true },
    })
  })

  it('maps cookie metadata and trusted-origin checks without exposing provider context', async () => {
    const provider = createIdentityProvider({})
    await expect(provider.getSessionTokenCookieName()).resolves.toBe('better-auth.session_token')
    await expect(provider.isTrustedOrigin('https://luckread.com')).resolves.toBe(true)
    await expect(provider.isTrustedOrigin('https://attacker.example')).resolves.toBe(false)
    expect('isTrustedOrigin' in provider).toBe(true)
    expect('$context' in provider).toBe(false)
  })
})
