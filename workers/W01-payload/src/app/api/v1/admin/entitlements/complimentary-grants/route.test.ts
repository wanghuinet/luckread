import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolvePrincipal: vi.fn(),
  callW08: vi.fn(),
  callW07: vi.fn(),
  serviceUnavailable: vi.fn(),
}))

vi.mock('../../../../../../auth/traffic-limit.js', () => ({
  TrafficLimitError: class TrafficLimitError extends Error {},
  enforceW01WriteRateLimit: vi.fn(async () => undefined),
  enforceW01WriteAccountRateLimit: vi.fn(async () => undefined),
  enforceW01WriteEndpointRateLimit: vi.fn(async () => undefined),
  rateLimitResponse: vi.fn(() => Response.json({ error: { code: 'RATE_LIMITED' } }, { status: 429 })),
}))
vi.mock('../../../../../../content/w03-content-client.js', () => ({
  resolveCookieContentPrincipal: mocks.resolvePrincipal,
}))
vi.mock('../../../../../../auth/w08-creator-client.js', () => ({
  callW08Creator: mocks.callW08,
  creatorServiceUnavailable: mocks.serviceUnavailable,
}))
vi.mock('../../../../../../subscription/w07-subscription-client.js', () => ({
  callW07Subscription: mocks.callW07,
  W07SubscriptionClientError: class extends Error {
    constructor(readonly status: number, readonly code: string) { super(code) }
  },
}))

import { GET, POST } from './route.js'

const principal = { userId: 'platform_admin_1', layer: 'L7' }
const body = {
  beneficiaryId: 'member_001',
  creatorId: 'creator_001',
  entitlementKey: 'creator.membership',
  expiresAt: '2026-12-10T00:00:00.000Z',
  reason: 'time-limited customer support compensation',
}

function makeRequest(value: unknown = body) {
  return new Request('https://luckread.test/api/v1/admin/entitlements/complimentary-grants', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: 'better-auth.session_token=session_test',
      'Idempotency-Key': 'admin_grant_0001',
      'X-LuckRead-Correlation-Id': 'corr_admin_grant',
    },
    body: JSON.stringify(value),
  })
}

describe('W01 admin complimentary entitlement route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.resolvePrincipal.mockResolvedValue(principal)
    mocks.callW08.mockResolvedValue(Response.json({
      decision: 'ALLOW',
      action: 'entitlement.grant.complimentary',
      resourceType: 'EntitlementGrant',
      policyVersion: 'casl-l0-l8-v1',
      layer: 'L7',
      subjectId: principal.userId,
    }))
    mocks.callW07.mockResolvedValue(Response.json({
      data: {
        grantId: 'grt_admin_complimentary_001',
        sourceType: 'ADMIN_COMPLIMENTARY',
        status: 'ACTIVE',
        effectiveAt: '2026-12-04T00:00:00.000Z',
        expiresAt: body.expiresAt,
      },
      requestId: 'req_admin_grant',
    }, { status: 201 }))
  })

  it('derives the administrator from the authenticated principal and requires W08 permission before W07', async () => {
    const response = await POST(makeRequest())
    expect(response.status).toBe(201)
    expect(mocks.resolvePrincipal).toHaveBeenCalledOnce()
    expect(mocks.callW08).toHaveBeenCalledOnce()
    const authRequest = mocks.callW08.mock.calls[0]?.[0] as Request
    await expect(authRequest.json()).resolves.toEqual({
      action: 'entitlement.grant.complimentary',
      resourceType: 'EntitlementGrant',
    })
    expect(mocks.callW07).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/internal/entitlements/complimentary-grants',
      method: 'POST',
      principal,
      body,
    }))
  })

  it('denies non-platform layers before contacting W08 or W07', async () => {
    mocks.resolvePrincipal.mockResolvedValue({ userId: 'support_agent_1', layer: 'L6' })
    const response = await POST(makeRequest())
    expect(response.status).toBe(403)
    expect(mocks.callW08).not.toHaveBeenCalled()
    expect(mocks.callW07).not.toHaveBeenCalled()
  })

  it('denies a W08 CASL decision before W07 is called', async () => {
    mocks.callW08.mockResolvedValue(Response.json({ decision: 'DENY' }))
    const response = await POST(makeRequest())
    expect(response.status).toBe(403)
    expect(mocks.callW07).not.toHaveBeenCalled()
  })

  it('rejects client-supplied actor or Grant identity fields', async () => {
    const response = await POST(makeRequest({ ...body, actorId: 'attacker', grantId: 'forged_grant' }))
    expect(response.status).toBe(400)
    expect(mocks.callW07).not.toHaveBeenCalled()
  })

  it('exposes POST only', async () => {
    const response = await GET()
    expect(response.status).toBe(405)
    expect(response.headers.get('Allow')).toBe('POST')
  })
})
