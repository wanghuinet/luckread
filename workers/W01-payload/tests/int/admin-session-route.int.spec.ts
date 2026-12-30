import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getBetterAuthPrincipal: vi.fn(),
}))

vi.mock('@/auth/w02-session-client', () => ({
  getBetterAuthPrincipal: mocks.getBetterAuthPrincipal,
  W02AuthClientError: class W02AuthClientError extends Error {
    constructor(readonly status: number) { super('W02 auth client error') }
  },
}))

import { GET } from '../../src/app/api/v1/admin/session/route'

const makeRequest = () => new Request('https://luckread.com/api/v1/admin/session', {
  headers: { cookie: 'better-auth.session_token=admin-session' },
})

describe('W01 Payload admin session endpoint', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(['L7', 'L8'] as const)('allows an active %s principal without exposing identity details', async (layer) => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer,
    })

    const response = await GET(makeRequest())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ data: { canAccessAdmin: true } })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(mocks.getBetterAuthPrincipal).toHaveBeenCalledOnce()
  })

  it('denies ordinary users', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'ACTIVE',
      userId: 'ordinary-user-123',
      email: 'member@example.test',
      layer: 'L2',
    })

    const response = await GET(makeRequest())

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { code: 'PERMISSION_DENIED', message: expect.any(String), details: {} }, requestId: expect.stringMatching(/^req_/) })
  })

  it('denies inactive and unverified accounts', async () => {
    mocks.getBetterAuthPrincipal.mockResolvedValue({
      active: true,
      accountState: 'PENDING_VERIFICATION',
      userId: 'admin-identity-123',
      email: 'admin@example.test',
      layer: 'L7',
    })

    const response = await GET(makeRequest())

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED', message: expect.any(String), details: {} }, requestId: expect.stringMatching(/^req_/) })
  })

  it('fails closed when W02 is unavailable', async () => {
    mocks.getBetterAuthPrincipal.mockRejectedValue(new Error('W02 unavailable'))

    const response = await GET(makeRequest())

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE', message: expect.any(String), details: {} }, requestId: expect.stringMatching(/^req_/) })
  })
})
