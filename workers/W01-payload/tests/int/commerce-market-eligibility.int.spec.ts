import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  enforcePublicReadRateLimit: vi.fn(async () => undefined),
  resolveCookieSubscriptionPrincipal: vi.fn(async (): Promise<any> => ({ userId: 'buyer_01', layer: 'L2' })),
  authorizeOrderPermission: vi.fn(async () => null),
  callW07Subscription: vi.fn(async () => new Response(JSON.stringify({
    data: {
      eligible: true,
      marketCode: 'SG',
      checkedAt: '2026-12-02T22:00:00.000Z',
      checkoutRecheckRequired: true,
    },
    requestId: 'req_market_check',
  }), { status: 200, headers: { 'content-type': 'application/json' } })),
}))

vi.mock('../../src/auth/traffic-limit.js', () => ({
  TrafficLimitError: class TrafficLimitError extends Error {},
  enforcePublicReadRateLimit: mocks.enforcePublicReadRateLimit,
  rateLimitResponse: () => new Response('rate limited', { status: 429 }),
}))
vi.mock('../../src/commerce/w07-commerce-client.js', () => ({
  authorizeOrderPermission: mocks.authorizeOrderPermission,
  orderAdapterError: (status: number, code: string, message: string) =>
    Response.json({ error: { code, message, details: {} } }, { status }),
  validateBuyerMarketCode: (value: unknown) =>
    typeof value === 'string' && /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(value) ? value : null,
}))
vi.mock('../../src/subscription/w07-subscription-client.js', () => ({
  resolveCookieSubscriptionPrincipal: mocks.resolveCookieSubscriptionPrincipal,
  callW07Subscription: mocks.callW07Subscription,
  W07SubscriptionClientError: class W07SubscriptionClientError extends Error {
    constructor(readonly status: number, readonly code: string, message: string) { super(message) }
  },
}))
vi.mock('../../src/auth/w08-creator-client.js', () => ({
  W08CreatorClientError: class W08CreatorClientError extends Error {},
}))

import { GET } from '../../src/app/api/v1/commerce/market-eligibility/route.js'

describe('W01 buyer market eligibility route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.enforcePublicReadRateLimit.mockResolvedValue(undefined)
    mocks.resolveCookieSubscriptionPrincipal.mockResolvedValue({ userId: 'buyer_01', layer: 'L2' })
    mocks.authorizeOrderPermission.mockResolvedValue(null)
    mocks.callW07Subscription.mockResolvedValue(new Response(JSON.stringify({
      data: {
        eligible: true,
        marketCode: 'SG',
        checkedAt: '2026-12-02T22:00:00.000Z',
        checkoutRecheckRequired: true,
      },
      requestId: 'req_market_check',
    }), { status: 200 }))
  })

  it('authenticates and forwards only the W01-validated buyer market as trusted W07 context', async () => {
    const planId = 'plan_' + 'a'.repeat(64)
    const request = new Request(
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG&selectedAmountMinor=1250',
      { headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US' } },
    )
    const response = await GET(request)
    expect(response.status).toBe(200)
    expect(mocks.authorizeOrderPermission).toHaveBeenCalledWith(request, { userId: 'buyer_01', layer: 'L2' }, 'order.create')
    expect(mocks.callW07Subscription).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/commerce/market-eligibility?planId=' + planId + '&selectedAmountMinor=1250',
      method: 'GET',
      resolvedBuyerMarketCode: 'SG',
    }))
  })

  it('rejects missing, malformed, duplicate and unexpected query parameters before calling W07', async () => {
    const planId = 'plan_' + 'b'.repeat(64)
    const requests = [
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId,
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=bad&buyerMarketCode=SG',
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=sg',
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&planId=' + planId + '&buyerMarketCode=SG',
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG&creatorId=forged',
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG&selectedAmountMinor=0',
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG&selectedAmountMinor=1.5',
    ]
    for (const url of requests) {
      const response = await GET(new Request(url))
      expect(response.status).toBe(400)
    }
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('does not call W07 when the buyer session is missing', async () => {
    mocks.resolveCookieSubscriptionPrincipal.mockResolvedValue(new Response('unauthorized', { status: 401 }))
    const planId = 'plan_' + 'c'.repeat(64)
    const response = await GET(new Request(
      'https://luckread.example/api/v1/commerce/market-eligibility?planId=' + planId + '&buyerMarketCode=SG',
    ))
    expect(response.status).toBe(401)
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })
})
