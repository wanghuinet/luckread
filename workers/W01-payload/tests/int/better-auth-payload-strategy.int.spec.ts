import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getBetterAuthPrincipal: vi.fn(),
}))

vi.mock('@/auth/w02-session-client', () => ({
  getBetterAuthPrincipal: mocks.getBetterAuthPrincipal,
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

    const result = await authenticate({ payload } as never, { headers } as never)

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

    const result = await authenticate({ payload } as never, { headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(payload.find).not.toHaveBeenCalled()
  })

  it('fails closed and emits a credential-free diagnostic when W02 is unavailable', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new W02AuthClientError(503, 'unavailable', 'W02_TIMEOUT'))
    const payload = { find: vi.fn() }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await authenticate({
      payload,
    } as never, {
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

  it('does not authenticate when the W01 profile projection is missing', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      userId: 'identity-without-profile',
      email: 'member@example.test',
      layer: 'L2',
    })
    const payload = { find: vi.fn().mockResolvedValue({ docs: [] }) }

    const result = await authenticate({ payload } as never, { headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
  })

  it('fails closed and records a safe diagnostic when the profile projection lookup fails', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      userId: 'identity-123',
      email: 'member@example.test',
      layer: 'L2',
    })
    const payload = { find: vi.fn().mockRejectedValue(new Error('database failure')) }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const result = await authenticate({ payload } as never, { headers: new Headers() } as never)

    expect(result).toEqual({ user: null })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('W01_PROFILE_LOOKUP_FAILED'))
    log.mockRestore()
  })
})
