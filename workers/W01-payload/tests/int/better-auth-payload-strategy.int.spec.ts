import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getBetterAuthPrincipal: vi.fn(),
  getW02SelfIdentityProfile: vi.fn(),
}))

vi.mock('@/auth/w02-session-client', () => ({
  getBetterAuthPrincipal: mocks.getBetterAuthPrincipal,
  getW02SelfIdentityProfile: mocks.getW02SelfIdentityProfile,
  W02AuthClientError: class W02AuthClientError extends Error {
    constructor(readonly status: number, message: string, readonly code?: string) {
      super(message)
    }
  },
}))

import { betterAuthPayloadStrategy } from '@/auth/better-auth-payload-strategy'
import { W02AuthClientError } from '@/auth/w02-session-client'

const authenticate = betterAuthPayloadStrategy.authenticate as NonNullable<typeof betterAuthPayloadStrategy.authenticate>

describe('Payload Better Auth strategy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('resolves a W02 principal and maps only its matching W01 profile', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      userId: 'identity-123',
      email: 'member@example.test',
      layer: 'L2',
    })
    const profile = { id: 'payload-user-1', identityId: 'identity-123', username: 'member' }
    const payload = { find: vi.fn().mockResolvedValue({ docs: [profile] }) }
    const headers = new Headers({ cookie: 'better-auth.session_token=opaque-session' })

    const result = await authenticate({ payload, headers } as never)

    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledTimes(1)
    const request = mocks.getBetterAuthPrincipal.mock.calls[0][0] as Request
    expect(request.headers.get('cookie')).toBe('better-auth.session_token=opaque-session')
    expect(payload.find).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'users',
      where: { identityId: { equals: 'identity-123' } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    }))
    expect(result).toEqual({ user: { collection: 'users', ...profile } })
  })

  it('does not authenticate an invalid or revoked W02 session', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new W02AuthClientError(401, 'authentication denied'))
    const payload = { find: vi.fn() }

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(payload.find).not.toHaveBeenCalled()
  })

  it('fails closed and emits a credential-free diagnostic when W02 is unavailable', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new W02AuthClientError(503, 'unavailable', 'W02_TIMEOUT'))
    const payload = { find: vi.fn() }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await authenticate({
      payload,
      headers: new Headers({ cookie: 'private-session-cookie', authorization: 'Bearer private-token' }),
    } as never)

    expect(result).toEqual({ user: null })
    expect(payload.find).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
    const diagnostic = String(log.mock.calls[0][0])
    expect(diagnostic).toContain('auth.payload_strategy.w02_unavailable')
    expect(diagnostic).toContain('W02_TIMEOUT')
    expect(diagnostic).not.toContain('private-session-cookie')
    expect(diagnostic).not.toContain('private-token')
    log.mockRestore()
  })

  it('does not authenticate or provision a Payload admin projection for an ordinary L2 user', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      userId: 'identity-without-profile',
      email: 'member@example.test',
      layer: 'L2',
    })
    const payload = {
      find: vi.fn().mockResolvedValue({ docs: [] }),
      create: vi.fn(),
    }

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(payload.create).not.toHaveBeenCalled()
    expect(mocks.getW02SelfIdentityProfile).not.toHaveBeenCalled()
  })

  it.each(['L7', 'L8'] as const)('repairs a missing numeric Payload projection only for a current %s principal', async (layer) => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer,
    })
    const profile = {
      id: 'admin-identity-123',
      username: 'admin123',
      email: 'admin@example.test',
      displayName: 'LuckRead Admin',
      bio: null as string | null,
      avatar: null as string | null,
      locale: 'en-US',
      timezone: 'UTC',
      updatedAt: '2026-12-30T00:00:00.000Z',
    }
    mocks.getW02SelfIdentityProfile.mockResolvedValue(profile)
    const created = { id: 42, identityId: profile.id, username: profile.username, email: profile.email }
    const payload = {
      find: vi.fn().mockResolvedValue({ docs: [] }),
      create: vi.fn().mockResolvedValue(created),
    }
    const headers = new Headers({ cookie: 'better-auth.session_token=admin-session' })

    const result = await authenticate({ payload, headers } as never)

    expect(mocks.getW02SelfIdentityProfile).toHaveBeenCalledTimes(1)
    const profileRequest = mocks.getW02SelfIdentityProfile.mock.calls[0][0] as Request
    expect(profileRequest.headers.get('cookie')).toBe('better-auth.session_token=admin-session')
    expect(payload.create).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'users',
      overrideAccess: true,
      depth: 0,
      data: expect.objectContaining({
        email: profile.email,
        identityId: profile.id,
        username: profile.username,
        displayName: profile.displayName,
        locale: 'en-US',
        timezone: 'UTC',
      }),
    }))
    expect(result).toEqual({ user: { collection: 'users', ...created } })
  })

  it('recovers a concurrent first-login projection insert by re-reading the W02 identity mapping', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer: 'L7',
    })
    mocks.getW02SelfIdentityProfile.mockResolvedValue({
      id: 'admin-identity-123',
      username: 'admin123',
      email: 'admin@example.test',
      displayName: 'LuckRead Admin',
      bio: null as string | null,
      avatar: null as string | null,
      locale: null,
      timezone: null,
      updatedAt: '2026-12-30T00:00:00.000Z',
    })
    const existing = { id: 42, identityId: 'admin-identity-123', username: 'admin123' }
    const payload = {
      find: vi.fn()
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [existing] }),
      create: vi.fn().mockRejectedValue(new Error('unique identityId conflict')),
    }

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(payload.create).toHaveBeenCalledOnce()
    expect(payload.find).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ user: { collection: 'users', ...existing } })
  })

  it('does not provision when the L7/L8 entitlement is revoked during profile lookup', async () => {
    mocks.getBetterAuthPrincipal
      .mockResolvedValueOnce({
        active: true,
        accountState: 'ACTIVE',
        userId: 'admin-identity-123',
        email: 'admin@example.test',
        layer: 'L7',
      })
      .mockResolvedValueOnce({
        active: true,
        accountState: 'ACTIVE',
        userId: 'admin-identity-123',
        email: 'admin@example.test',
        layer: 'L2',
      })
    mocks.getW02SelfIdentityProfile.mockResolvedValue({
      id: 'admin-identity-123',
      username: 'admin123',
      email: 'admin@example.test',
      displayName: 'LuckRead Admin',
      bio: null as string | null,
      avatar: null as string | null,
      locale: null,
      timezone: null,
      updatedAt: '2026-12-30T00:00:00.000Z',
    })
    const payload = {
      find: vi.fn().mockResolvedValue({ docs: [] }),
      create: vi.fn(),
    }

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ user: null })
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('fails closed when the authoritative W02 profile does not match the authenticated principal', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer: 'L7',
    })
    mocks.getW02SelfIdentityProfile.mockResolvedValue({
      id: 'different-identity',
      username: 'admin123',
      email: 'admin@example.test',
      displayName: 'LuckRead Admin',
      bio: null as string | null,
      avatar: null as string | null,
      locale: null,
      timezone: null,
      updatedAt: '2026-12-30T00:00:00.000Z',
    })
    const payload = {
      find: vi.fn().mockResolvedValue({ docs: [] }),
      create: vi.fn(),
    }

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(payload.create).not.toHaveBeenCalled()
  })

  it('fails closed and records a safe diagnostic when the profile projection lookup fails', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'identity-123',
      email: 'member@example.test',
      layer: 'L7',
    })
    const databaseError = Object.assign(new Error('private query and connection details'), { code: '42P01' })
    const payload = { find: vi.fn().mockRejectedValue(databaseError) }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(log).toHaveBeenCalledTimes(1)
    const diagnostic = String(log.mock.calls[0][0])
    expect(diagnostic).toContain('W01_PROFILE_LOOKUP_FAILED')
    expect(diagnostic).toContain('"stage":"payload.find.initial"')
    expect(diagnostic).toContain('"errorName":"Error"')
    expect(diagnostic).toContain('"databaseCode":"42P01"')
    expect(diagnostic).not.toContain('private query and connection details')
    log.mockRestore()
  })
  it('preserves the original safe Payload create failure when conflict recovery finds no projection', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer: 'L7',
    })
    mocks.getW02SelfIdentityProfile.mockResolvedValue({
      id: 'admin-identity-123',
      username: 'admin123',
      email: 'admin@example.test',
      displayName: 'LuckRead Admin',
      bio: null,
      avatar: null,
      locale: null,
      timezone: null,
      updatedAt: '2026-12-30T00:00:00.000Z',
    })
    const createError = Object.assign(new Error('private database detail'), { code: '23505' })
    const payload = {
      find: vi.fn()
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] }),
      create: vi.fn().mockRejectedValue(createError),
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await authenticate({ payload, headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(payload.find).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledTimes(1)
    const diagnostic = String(log.mock.calls[0][0])
    expect(diagnostic).toContain('"stage":"payload.create"')
    expect(diagnostic).toContain('"errorName":"Error"')
    expect(diagnostic).toContain('"databaseCode":"23505"')
    expect(diagnostic).not.toContain('private database detail')
    log.mockRestore()
  })

})
