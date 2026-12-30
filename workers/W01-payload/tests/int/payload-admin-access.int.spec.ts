import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getBetterAuthPrincipal: vi.fn(),
}))

vi.mock('@/auth/w02-session-client', () => ({
  getBetterAuthPrincipal: mocks.getBetterAuthPrincipal,
}))

import { payloadAdminOnly } from '../../src/auth/payload-admin-access'

const request = () => ({
  headers: new Headers({ cookie: 'better-auth.session_token=admin-session' }),
})

describe('Payload CMS admin access', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['L7', 'L8'] as const)('allows an active %s principal', async (layer) => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      layer,
    })

    expect(await payloadAdminOnly({ req: request() } as never)).toBe(true)
    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledOnce()
  })

  it('re-resolves the W02 layer on every access so expired L8 falls back to still-effective L7', async () => {
    mocks.getBetterAuthPrincipal
      .mockResolvedValueOnce({ active: true, accountState: 'ACTIVE', layer: 'L8' })
      .mockResolvedValueOnce({ active: true, accountState: 'ACTIVE', layer: 'L7' })

    expect(await payloadAdminOnly({ req: request() } as never)).toBe(true)
    expect(await payloadAdminOnly({ req: request() } as never)).toBe(true)
    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledTimes(2)
  })

  it.each([
    { active: true, accountState: 'PENDING_VERIFICATION', layer: 'L7' },
    { active: true, accountState: 'SUSPENDED', layer: 'L8' },
    { active: true, accountState: 'ACTIVE', layer: 'L2' },
    { active: false, accountState: 'ACTIVE', layer: 'L7' },
  ])('denies a principal without an active L7/L8 admin entitlement', async (principal) => {
    mocks.getBetterAuthPrincipal.mockResolvedValue(principal)

    expect(await payloadAdminOnly({ req: request() } as never)).toBe(false)
  })

  it('fails closed when W02 cannot revalidate the session and layer', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new Error('W02 unavailable'))

    expect(await payloadAdminOnly({ req: request() } as never)).toBe(false)
  })
})
