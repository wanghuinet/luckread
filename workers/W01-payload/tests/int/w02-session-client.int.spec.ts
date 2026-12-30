import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCloudflareContext: vi.fn(),
}))

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.getCloudflareContext,
}))

import { getW02SelfIdentityProfile, W02AuthClientError } from '../../src/auth/w02-session-client'

const profile = {
  id: 'w02-identity-123',
  username: 'admin123',
  email: 'admin@example.test',
  displayName: 'LuckRead Admin',
  bio: null as string | null,
  avatar: null as string | null,
  locale: 'en-US',
  timezone: 'UTC',
  updatedAt: '2026-12-30T00:00:00.000Z',
}

describe('W01 W02 self-profile projection client', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reads only the current session subject through the W02 service binding', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL) => Response.json({ data: profile }, {
      headers: { 'cache-control': 'no-store' },
    }))
    mocks.getCloudflareContext.mockResolvedValue({ env: { W02_AUTH: { fetch } } })
    const request = new Request('https://luckread-w01.internal/admin', {
      headers: {
        cookie: 'better-auth.session_token=private-session',
        authorization: 'Bearer private-bearer',
      },
    })

    await expect(getW02SelfIdentityProfile(request)).resolves.toEqual(profile)

    expect(fetch).toHaveBeenCalledOnce()
    const forwarded = fetch.mock.calls[0]?.[0] as Request
    expect(new URL(forwarded.url).pathname).toBe('/internal/identity/profile/me')
    expect(forwarded.method).toBe('GET')
    expect(forwarded.headers.get('X-LuckRead-Caller')).toBe('W01')
    expect(forwarded.headers.get('X-LuckRead-Transport-Version')).toBe('1.0')
    expect(forwarded.headers.get('cookie')).toBe('better-auth.session_token=private-session')
    expect(forwarded.headers.get('authorization')).toBe('Bearer private-bearer')
    expect(forwarded.url).not.toContain('w02-identity-123')
  })

  it('fails closed when W02 has no authoritative profile for the current session', async () => {
    const fetch = vi.fn(async () => Response.json(
      { error: { code: 'NOT_FOUND' } },
      { status: 404 },
    ))
    mocks.getCloudflareContext.mockResolvedValue({ env: { W02_AUTH: { fetch } } })

    await expect(getW02SelfIdentityProfile(new Request('https://luckread-w01.internal/admin')))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' })
  })

  it('fails closed when the W02 service binding is absent', async () => {
    mocks.getCloudflareContext.mockResolvedValue({ env: {} })

    await expect(getW02SelfIdentityProfile(new Request('https://luckread-w01.internal/admin')))
      .rejects.toBeInstanceOf(W02AuthClientError)
  })
})
