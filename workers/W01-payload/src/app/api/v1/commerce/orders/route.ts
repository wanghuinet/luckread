import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../auth/traffic-limit.js'
import {
  authorizeGroupWorkspacePurchase,
  authorizeOrderPermission,
  mapOrderAdapterError,
  orderAdapterError,
  readBoundedOrderBody,
  validateBuyerMarketCode,
  validateCreatedCommerceOrderEnvelope,
  validateOrderIdempotencyKey,
} from '../../../../../commerce/w07-commerce-client.js'
import { resolveCookieSubscriptionPrincipal, callW07Subscription, W07SubscriptionClientError } from '../../../../../subscription/w07-subscription-client.js'
import { resolveTrustedBuyerMarketCode } from '../../../../../content/w03-content-client.js'
import { callW06CommerceOrderAudit, W06ModerationClientError } from '../../../../../moderation/w06-moderation-client.js'
import { W08CreatorClientError } from '../../../../../auth/w08-creator-client.js'

/** W01 authenticates and authorizes order creation, then requires W06 durable audit confirmation for every successful W07 result. */
export async function POST(request: Request): Promise<Response> {
  try {
    // Edge/origin before identity; account and fixed-operation buckets before W08/W07.
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('createCommerceOrder')

    const denied = await authorizeOrderPermission(request, principal, 'order.create')
    if (denied) return denied

    const idempotencyKey = validateOrderIdempotencyKey(request.headers.get('Idempotency-Key'))
    if (idempotencyKey instanceof Response) return idempotencyKey

    const parsed = await readBoundedOrderBody(request)
    if (parsed.ok === false) return parsed.response
    if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) return orderAdapterError(400, 'VALIDATION_FAILED', 'Buyer market and order items are required')
    const checkoutInput = parsed.value as Record<string, unknown>
    if (Object.keys(checkoutInput).some((key) => !['buyerMarketCode', 'items', 'couponCode', 'gift'].includes(key))) return orderAdapterError(400, 'VALIDATION_FAILED', 'Order request contains unsupported fields')
    if (checkoutInput.gift !== undefined && checkoutInput.gift !== true) return orderAdapterError(400, 'VALIDATION_FAILED', 'Gift intent must be explicitly true')
    if (checkoutInput.gift === true && checkoutInput.couponCode !== undefined) return orderAdapterError(400, 'VALIDATION_FAILED', 'Gift orders cannot use coupons')
    if (checkoutInput.couponCode !== undefined && (typeof checkoutInput.couponCode !== 'string' || !/^LR[A-F0-9]{48}$/.test(checkoutInput.couponCode))) return orderAdapterError(400, 'VALIDATION_FAILED', 'Coupon code is invalid')
    const groupItems = checkoutInput.items.filter((item) =>
      item !== null && typeof item === 'object' && !Array.isArray(item) &&
      Object.hasOwn(item as Record<string, unknown>, 'groupWorkspaceId'),
    ) as Array<Record<string, unknown>>
    if (groupItems.length > 0) {
      if (checkoutInput.items.length !== 1 || groupItems.length !== 1 ||
          typeof groupItems[0]!.groupWorkspaceId !== 'string' ||
          checkoutInput.couponCode !== undefined || checkoutInput.gift === true) {
        return orderAdapterError(400, 'VALIDATION_FAILED', 'Group seat checkout requires one workspace-scoped item without coupons or gifts')
      }
      const groupAuthorization = await authorizeGroupWorkspacePurchase(request, groupItems[0]!.groupWorkspaceId as string)
      if (groupAuthorization) return groupAuthorization
    }
    const buyerMarketCode = validateBuyerMarketCode(checkoutInput.buyerMarketCode)
    if (!buyerMarketCode || !Array.isArray(checkoutInput.items)) {
      return orderAdapterError(400, 'VALIDATION_FAILED', 'A valid buyer billing country/region and order items are required')
    }
    const containsSingleArticleOffer = checkoutInput.items.some((item) =>
      item !== null && typeof item === 'object' && !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).itemRef === 'string' &&
      /^aof_[a-f0-9]{64}$/.test((item as Record<string, unknown>).itemRef as string),
    )
    let resolvedBuyerMarketCode = buyerMarketCode
    if (containsSingleArticleOffer) {
      const edgeResolvedBuyerMarketCode = resolveTrustedBuyerMarketCode(request)
      if (!edgeResolvedBuyerMarketCode) {
        return orderAdapterError(503, 'BUYER_MARKET_UNRESOLVED', 'Trusted buyer market could not be resolved')
      }
      if (buyerMarketCode !== edgeResolvedBuyerMarketCode) {
        return orderAdapterError(400, 'BUYER_MARKET_MISMATCH', 'Buyer billing market does not match the trusted edge market')
      }
      resolvedBuyerMarketCode = edgeResolvedBuyerMarketCode
    }

    const w07Response = await callW07Subscription({
      request,
      pathname: '/commerce/orders',
      method: 'POST',
      principal,
      resolvedBuyerMarketCode,
      body: { items: checkoutInput.items, ...(typeof checkoutInput.couponCode === 'string' ? { couponCode: checkoutInput.couponCode } : {}), ...(checkoutInput.gift === true ? { gift: true } : {}) },
    })
    if (!w07Response.ok) return w07Response
    if (w07Response.status !== 200 && w07Response.status !== 201) {
      return orderAdapterError(503, 'ORDER_RESPONSE_INVALID', 'Order result could not be verified')
    }

    const w07Envelope: unknown = await w07Response.clone().json().catch((): null => null)
    const order = validateCreatedCommerceOrderEnvelope(w07Envelope)
    if (!order) return orderAdapterError(503, 'ORDER_RESPONSE_INVALID', 'Order result could not be verified')
    if (checkoutInput.gift === true) {
      const data = w07Envelope && typeof w07Envelope === 'object' && !Array.isArray(w07Envelope)
        ? (w07Envelope as { data?: unknown }).data : null
      const gift = data && typeof data === 'object' && !Array.isArray(data)
        ? (data as { gift?: unknown }).gift : null
      if (!gift || typeof gift !== 'object' || Array.isArray(gift)) {
        return orderAdapterError(503, 'GIFT_ORDER_RESPONSE_INVALID', 'Gift order result could not be verified')
      }
      const giftValue = gift as Record<string, unknown>
      const validStatus = ['PENDING_PAYMENT', 'READY', 'CLAIMED', 'EXPIRED', 'REVOKED', 'REFUND_PENDING', 'REFUNDED'].includes(String(giftValue.status))
      const validToken = giftValue.claimToken === null ||
        (typeof giftValue.claimToken === 'string' && /^[a-f0-9]{64}$/.test(giftValue.claimToken))
      const tokenRequired = giftValue.status === 'PENDING_PAYMENT' || giftValue.status === 'READY'
      if (typeof giftValue.giftId !== 'string' || !/^gift_[a-f0-9]{64}$/.test(giftValue.giftId) ||
          !validStatus || !Object.hasOwn(giftValue, 'claimToken') || !validToken ||
          (tokenRequired && typeof giftValue.claimToken !== 'string')) {
        return orderAdapterError(503, 'GIFT_ORDER_RESPONSE_INVALID', 'Gift order result could not be verified')
      }
    }

    const auditResponse = await callW06CommerceOrderAudit({ request, principal, body: order })
    const auditResult: unknown = await auditResponse.json().catch((): null => null)
    if (
      (auditResponse.status !== 200 && auditResponse.status !== 201) ||
      !auditResult || typeof auditResult !== 'object' ||
      (auditResult as { eventId?: unknown }).eventId !== order.eventId ||
      (auditResult as { action?: unknown }).action !== 'commerce.order.created' ||
      (auditResult as { targetType?: unknown }).targetType !== 'Order' ||
      (auditResult as { targetId?: unknown }).targetId !== order.orderId
    ) {
      return orderAdapterError(503, 'AUDIT_UNAVAILABLE', 'Order audit was not durably confirmed')
    }
    return w07Response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) {
      return orderAdapterError(error.status, error.code, error.message)
    }
    if (error instanceof W06ModerationClientError) {
      return orderAdapterError(503, 'AUDIT_UNAVAILABLE', 'Order audit service unavailable')
    }
    if (error instanceof W08CreatorClientError) {
      return orderAdapterError(503, 'AUTHORIZATION_UNAVAILABLE', 'Order authorization unavailable')
    }
    return mapOrderAdapterError(error)
  }
}
