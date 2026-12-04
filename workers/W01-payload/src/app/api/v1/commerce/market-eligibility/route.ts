import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../auth/traffic-limit.js'
import {
  authorizeOrderPermission,
  mapOrderAdapterError,
  orderAdapterError,
  validateBuyerMarketCode,
  resolveTrustedBuyerMarketCode,
} from '../../../../../commerce/w07-commerce-client.js'
import { resolveCookieSubscriptionPrincipal, callW07Subscription, W07SubscriptionClientError } from '../../../../../subscription/w07-subscription-client.js'
import { W08CreatorClientError } from '../../../../../auth/w08-creator-client.js'

function noStore(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('cache-control', 'no-store')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/** Read-only eligibility check; W07 re-resolves live seller, market, W06 policy and provider evidence. */
export async function GET(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('checkCommerceMarketEligibility')

    const denied = await authorizeOrderPermission(request, principal, 'order.read')
    if (denied) return denied

    const url = new URL(request.url)
    const planId = url.searchParams.get('planId')
    const offerId = url.searchParams.get('offerId')
    const itemRef = planId ?? offerId ?? ''
    const buyerMarketCode = resolveTrustedBuyerMarketCode(request)
    const assertedBuyerMarketCode = validateBuyerMarketCode(url.searchParams.get('buyerMarketCode'))
    if (url.searchParams.size !== 2 ||
        !(planId === null ? /^aof_[a-f0-9]{64}$/.test(itemRef) : /^plan_[a-f0-9]{64}$/.test(itemRef))) {
      return orderAdapterError(400, 'VALIDATION_FAILED', 'A valid membership plan or single-article offer and buyer market assertion are required')
    }
    if (!assertedBuyerMarketCode) return orderAdapterError(400, 'VALIDATION_FAILED', 'Buyer market assertion is invalid')
    if (!buyerMarketCode) return orderAdapterError(503, 'BUYER_MARKET_UNAVAILABLE', 'Trusted buyer market could not be resolved')
    if (assertedBuyerMarketCode !== buyerMarketCode) {
      return orderAdapterError(403, 'BUYER_MARKET_MISMATCH', 'Buyer market assertion does not match trusted edge geolocation')
    }

    const response = await callW07Subscription({
      request,
      pathname: '/commerce/market-eligibility?' + (planId === null ? 'offerId=' : 'planId=') + encodeURIComponent(itemRef),
      method: 'GET',
      principal,
      resolvedBuyerMarketCode: buyerMarketCode,
    })
    if (!response.ok) return noStore(response)
    const payload: unknown = await response.clone().json().catch((): null => null)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return orderAdapterError(503, 'ELIGIBILITY_RESPONSE_INVALID', 'Market eligibility could not be verified')
    }
    const data = (payload as Record<string, unknown>).data
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        (data as Record<string, unknown>).eligible !== true ||
        (data as Record<string, unknown>).marketCode !== buyerMarketCode ||
        typeof (data as Record<string, unknown>).checkedAt !== 'string' ||
        !Number.isFinite(Date.parse((data as Record<string, unknown>).checkedAt as string))) {
      return orderAdapterError(503, 'ELIGIBILITY_RESPONSE_INVALID', 'Market eligibility could not be verified')
    }
    return noStore(response)
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return orderAdapterError(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return orderAdapterError(503, 'AUTHORIZATION_UNAVAILABLE', 'Order authorization unavailable')
    return mapOrderAdapterError(error)
  }
}
