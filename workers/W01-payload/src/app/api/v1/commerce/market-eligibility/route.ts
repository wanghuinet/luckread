import {
  TrafficLimitError,
  enforcePublicReadRateLimit,
  rateLimitResponse,
} from '../../../../../auth/traffic-limit.js'
import {
  authorizeOrderPermission,
  orderAdapterError,
  validateBuyerMarketCode,
} from '../../../../../commerce/w07-commerce-client.js'
import {
  resolveCookieSubscriptionPrincipal,
  callW07Subscription,
  W07SubscriptionClientError,
} from '../../../../../subscription/w07-subscription-client.js'
import { W08CreatorClientError } from '../../../../../auth/w08-creator-client.js'

const PLAN_ID = /^plan_[a-f0-9]{64}$/

/** Read-only advisory market preflight; order creation remains the final authority. */
export async function GET(request: Request): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal

    const denied = await authorizeOrderPermission(request, principal, 'order.create')
    if (denied) return denied

    const url = new URL(request.url)
    const keys = [...url.searchParams.keys()]
    const planId = url.searchParams.get('planId') ?? ''
    const buyerMarketCode = validateBuyerMarketCode(url.searchParams.get('buyerMarketCode'))
    const selectedAmountText = url.searchParams.get('selectedAmountMinor')
    const selectedAmountMinor = selectedAmountText === null ? undefined : Number(selectedAmountText)
    if (
      (keys.length !== 2 && keys.length !== 3) ||
      new Set(keys).size !== keys.length ||
      !keys.includes('planId') ||
      !keys.includes('buyerMarketCode') ||
      keys.some((key) => !['planId', 'buyerMarketCode', 'selectedAmountMinor'].includes(key)) ||
      url.searchParams.getAll('planId').length !== 1 ||
      url.searchParams.getAll('buyerMarketCode').length !== 1 ||
      url.searchParams.getAll('selectedAmountMinor').length > 1 ||
      (selectedAmountText !== null &&
        (!/^[1-9][0-9]*$/.test(selectedAmountText) ||
          !Number.isSafeInteger(selectedAmountMinor) || selectedAmountMinor! > 2_147_483_647)) ||
      !PLAN_ID.test(planId) ||
      !buyerMarketCode
    ) {
      return orderAdapterError(400, 'VALIDATION_FAILED', 'A valid plan and buyer billing country/region are required')
    }

    const internalQuery = new URLSearchParams({ planId })
    if (selectedAmountMinor !== undefined) internalQuery.set('selectedAmountMinor', String(selectedAmountMinor))
    return await callW07Subscription({
      request,
      pathname: '/commerce/market-eligibility?' + internalQuery.toString(),
      method: 'GET',
      principal,
      resolvedBuyerMarketCode: buyerMarketCode,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) {
      return orderAdapterError(error.status, error.code, error.message)
    }
    if (error instanceof W08CreatorClientError) {
      return orderAdapterError(503, 'AUTHORIZATION_UNAVAILABLE', 'Order authorization unavailable')
    }
    return orderAdapterError(503, 'SERVICE_UNAVAILABLE', 'Market eligibility is temporarily unavailable')
  }
}
