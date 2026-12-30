import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getBetterAuthPrincipal: vi.fn(),
  getW02SelfIdentityProfile: vi.fn(),
}))

vi.mock('@/auth/w02-session-client', () => ({
  getBetterAuthPrincipal: mocks.getBetterAuthPrincipal,
  getW02SelfIdentityProfile: mocks.getW02SelfIdentityProfile,
  W02AuthClientError: class W02AuthClientError extends Error {
    constructor(readonly status: number) { super('W02 auth client error') }
  },
}))

import { GET } from '../../src/app/api/v1/admin/session/route'

const makeRequest = () => new Request('https://luckread.com/api/v1/admin/session', {
  headers: { cookie: 'better-auth.session_token=admin-session' },
})

const profile = {
  id: 'admin-identity-123',
  username: 'admin123',
  email: 'admin@example.test',
  displayName: 'LuckRead Admin',
  bio: null,
  avatar: null,
  locale: 'en-US',
  timezone: 'UTC',
  updatedAt: '2026-12-30T00:00:00.000Z',
}

describe('W01 Payload admin session endpoint', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['L7', 'L8'] as const)('allows an active %s principal without exposing identity details', async (layer) => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: profile.id,
      email: profile.email,
      layer,
    })
    mocks.getW02SelfIdentityProfile.mockResolvedValue(profile)

    const response = await GET(makeRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ data: { canAccessAdmin: true } })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledOnce()
    expect(mocks.getW02SelfIdentityProfile).toHaveBeenCalledOnce()
  })

  it('denies ordinary users and does not request their profile for admin provisioning', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'ordinary-user-123',
      email: 'member@example.test',
      layer: 'L2',
    })

    const response = await GET(makeRequest())

    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: { code: 'PERMISSION_DENIED' } })
    expect(mocks.getW02SelfIdentityProfile).not.toHaveBeenCalled()
  })

  it('denies inactive and unverified accounts', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'PENDING_VERIFICATION',
      userId: profile.id,
      email: profile.email,
      layer: 'L7',
    })

    const response = await GET(makeRequest())

    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: { code: 'UNAUTHENTICATED' } })
    expect(mocks.getW02SelfIdentityProfile).not.toHaveBeenCalled()
  })

  it('fails closed when the W02 profile does not match the authenticated principal', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: profile.id,
      email: profile.email,
      layer: 'L7',
    })
    mocks.getW02SelfIdentityProfile.mockResolvedValue({
      ...profile,
      id: 'different-identity',
    })

    const response = await GET(makeRequest())

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: { code: 'ADMIN_PROFILE_NOT_READY' } })
  })

  it('fails closed when W02 is unavailable', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new Error('W02 unavailable'))

    const response = await GET(makeRequest())

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: { code: 'ADMIN_SESSION_UNAVAILABLE' } })
  })
})
