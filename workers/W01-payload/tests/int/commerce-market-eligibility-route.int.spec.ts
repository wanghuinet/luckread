import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  class MockTrafficLimitError extends Error {}
  class MockW07SubscriptionClientError extends Error {
    status = 503
    code = 'SERVICE_UNAVAILABLE'
  }
  class MockW08CreatorClientError extends Error {}
  return {
    MockTrafficLimitError,
    MockW07SubscriptionClientError,
    MockW08CreatorClientError,
    enforceWriteRateLimit: vi.fn(async (_request: Request) => undefined),
    enforceWriteAccountRateLimit: vi.fn(async (_accountId: string) => undefined),
    enforceWriteEndpointRateLimit: vi.fn(async (_endpoint: string) => undefined),
    rateLimitResponse: vi.fn((_request: Request) => Response.json(
      { error: { code: 'RATE_LIMITED', details: { retryAfter: 60 } } },
      { status: 429, headers: { 'retry-after': '60' } },
    )),
    resolvePrincipal: vi.fn(async (_request: Request) => ({ userId: 'buyer_market_test', layer: 'L2' })),
    callW07Subscription: vi.fn(async (_input: unknown) => Response.json({
      data: { eligible: true, marketCode: 'SG', checkedAt: '2026-12-02T12:00:00.000Z' },
      requestId: 'req_market_eligibility_test',
    })),
    callW08Creator: vi.fn(async (_request: Request) => Response.json({ data: { decision: 'ALLOW' } })),
  }
})

vi.mock('../../src/auth/traffic-limit.js', () => ({
  TrafficLimitError: mocks.MockTrafficLimitError,
  enforceW01WriteRateLimit: mocks.enforceWriteRateLimit,
  enforceW01WriteAccountRateLimit: mocks.enforceWriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit: mocks.enforceWriteEndpointRateLimit,
  rateLimitResponse: mocks.rateLimitResponse,
}))

vi.mock('../../src/subscription/w07-subscription-client.js', () => ({
  resolveCookieSubscriptionPrincipal: mocks.resolvePrincipal,
  callW07Subscription: mocks.callW07Subscription,
  W07SubscriptionClientError: mocks.MockW07SubscriptionClientError,
}))

vi.mock('../../src/auth/w08-creator-client.js', () => ({
  callW08Creator: mocks.callW08Creator,
  W08CreatorClientError: mocks.MockW08CreatorClientError,
}))

import { GET } from '../../src/app/api/v1/commerce/market-eligibility/route.js'

const planId = 'plan_' + 'a'.repeat(64)
const requestFor = (market = 'SG') => {
  const request = new Request(
  'https://www.luckread.com/api/v1/commerce/market-eligibility?planId=' + planId +
    '&buyerMarketCode=' + encodeURIComponent(market),
  { headers: { Cookie: 'better-auth.session_token=test-session-cookie', 'cf-ipcountry': 'US' } },
  )
  return request
}

beforeEach(() => {
  mocks.enforceWriteRateLimit.mockReset()
  mocks.enforceWriteRateLimit.mockResolvedValue(undefined)
  mocks.enforceWriteAccountRateLimit.mockReset()
  mocks.enforceWriteAccountRateLimit.mockResolvedValue(undefined)
  mocks.enforceWriteEndpointRateLimit.mockReset()
  mocks.enforceWriteEndpointRateLimit.mockResolvedValue(undefined)
  mocks.rateLimitResponse.mockClear()
  mocks.resolvePrincipal.mockReset()
  mocks.resolvePrincipal.mockResolvedValue({ userId: 'buyer_market_test', layer: 'L2' })
  mocks.callW07Subscription.mockReset()
  mocks.callW07Subscription.mockResolvedValue(Response.json({
    data: { eligible: true, marketCode: 'US-CA', checkedAt: '2026-12-02T12:00:00.000Z' },
    requestId: 'req_market_eligibility_test',
  }))
  mocks.callW08Creator.mockReset()
  mocks.callW08Creator.mockResolvedValue(Response.json({ data: { decision: 'ALLOW' } }))
})

describe('W01 membership market eligibility route', () => {
  it('authenticates, rate-limits, requires order.read and forwards only the validated market to W07', async () => {
    const request = requestFor()
    const response = await GET(request)

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(mocks.enforceWriteRateLimit).toHaveBeenCalledWith(request)
    expect(mocks.enforceWriteAccountRateLimit).toHaveBeenCalledWith('buyer_market_test')
    expect(mocks.enforceWriteEndpointRateLimit).toHaveBeenCalledWith('checkCommerceMarketEligibility')
    expect(mocks.callW08Creator).toHaveBeenCalledTimes(1)
    const permissionRequest = mocks.callW08Creator.mock.calls[0]?.[0] as unknown as Request
    await expect(permissionRequest.clone().json()).resolves.toMatchObject({
      action: 'order.read',
      resourceType: 'Order',
      resourceAttributes: { ownerId: 'buyer_market_test' },
    })
    expect(mocks.callW07Subscription).toHaveBeenCalledTimes(1)
    const w07Input = mocks.callW07Subscription.mock.calls[0]?.[0] as {
      pathname: string; method: string; resolvedBuyerMarketCode: string; principal: { userId: string }
    }
    expect(w07Input).toMatchObject({
      pathname: '/commerce/market-eligibility?planId=' + planId,
      method: 'GET',
      resolvedBuyerMarketCode: 'SG',
      principal: { userId: 'buyer_market_test' },
    })
  })

  it('continues to use the explicit buyer declaration for membership eligibility', async () => {
    const response = await GET(requestFor('SG'))
    expect(response.status).toBe(200)
    expect(mocks.callW07Subscription).toHaveBeenCalledWith(expect.objectContaining({ resolvedBuyerMarketCode: 'SG' }))
  })

  it('forwards the exact trusted edge market for a matching single-article assertion', async () => {
    mocks.callW07Subscription.mockResolvedValueOnce(Response.json({
      data: { eligible: true, marketCode: 'US-CA', checkedAt: '2026-12-02T12:00:00.000Z' },
      requestId: 'req_article_market_eligibility_test',
    }))
    const request = new Request(
      'https://www.luckread.com/api/v1/commerce/market-eligibility?offerId=' + 'aof_' + 'a'.repeat(64) + '&buyerMarketCode=US-CA',
      { headers: { Cookie: 'better-auth.session_token=test-session-cookie' } },
    )
    Object.defineProperty(request, 'cf', { value: { country: 'US', regionCode: 'CA' } })
    const response = await GET(request)
    expect(response.status).toBe(200)
    expect(mocks.callW07Subscription).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/commerce/market-eligibility?offerId=' + 'aof_' + 'a'.repeat(64),
      resolvedBuyerMarketCode: 'US-CA',
    }))
  })

  it('requires edge-resolved market for single-article offer eligibility', async () => {
    const request = new Request(
      'https://www.luckread.com/api/v1/commerce/market-eligibility?offerId=' + 'aof_' + 'a'.repeat(64) + '&buyerMarketCode=SG',
      { headers: { Cookie: 'better-auth.session_token=test-session-cookie', 'cf-ipcountry': 'US' } },
    )
    Object.defineProperty(request, 'cf', { value: { country: 'US', regionCode: 'CA' } })
    const response = await GET(request)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: { code: 'BUYER_MARKET_MISMATCH' } })
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('fails closed for single-article eligibility when trusted edge geolocation is unavailable', async () => {
    const request = new Request(
      'https://www.luckread.com/api/v1/commerce/market-eligibility?offerId=' + 'aof_' + 'a'.repeat(64) + '&buyerMarketCode=US',
      { headers: { Cookie: 'better-auth.session_token=test-session-cookie' } },
    )
    const response = await GET(request)
    expect(response.status).toBe(503)
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('rejects invalid buyer markets without calling W07', async () => {
    const response = await GET(requestFor('ZZ'))
    expect(response.status).toBe(400)
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('rejects duplicate buyer-market query parameters before W07 resolution', async () => {
    const request = new Request(
      'https://www.luckread.com/api/v1/commerce/market-eligibility?planId=' + planId +
        '&buyerMarketCode=SG&buyerMarketCode=US',
      { headers: { Cookie: 'better-auth.session_token=test-session-cookie' } },
    )
    const response = await GET(request)
    expect(response.status).toBe(400)
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('does not forward when W08 denies order.read', async () => {
    mocks.callW08Creator.mockResolvedValueOnce(Response.json({ data: { decision: 'DENY' } }))
    const response = await GET(requestFor())
    expect(response.status).toBe(403)
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('stops before identity and service calls when the edge rate limit is exceeded', async () => {
    const request = requestFor()
    mocks.enforceWriteRateLimit.mockRejectedValueOnce(new mocks.MockTrafficLimitError())
    const response = await GET(request)
    expect(response.status).toBe(429)
    expect(mocks.rateLimitResponse).toHaveBeenCalledWith(request)
    expect(mocks.resolvePrincipal).not.toHaveBeenCalled()
    expect(mocks.callW08Creator).not.toHaveBeenCalled()
    expect(mocks.callW07Subscription).not.toHaveBeenCalled()
  })

  it('fails closed when W07 cannot verify market eligibility', async () => {
    mocks.callW07Subscription.mockResolvedValueOnce(Response.json(
      { error: { code: 'SERVICE_UNAVAILABLE' } },
      { status: 503 },
    ))
    const response = await GET(requestFor())
    expect(response.status).toBe(503)
  })

  it('rejects a malformed W07 eligibility envelope', async () => {
    mocks.callW07Subscription.mockResolvedValueOnce(Response.json({
      data: { eligible: true, marketCode: 'US-CA', checkedAt: 'not-a-date' },
      requestId: 'req_invalid',
    }))
    const response = await GET(requestFor())
    expect(response.status).toBe(503)
  })
})
