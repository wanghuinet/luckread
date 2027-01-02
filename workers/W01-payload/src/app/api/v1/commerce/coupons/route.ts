import {
  callW07Subscription,
  resolveCookieSubscriptionPrincipal,
  W07SubscriptionClientError,
} from '../../../../../subscription/w07-subscription-client.js'
import { callW08Creator, W08CreatorClientError } from '../../../../../auth/w08-creator-client.js'
import { callW06CouponOperationAudit, W06ModerationClientError } from '../../../../../moderation/w06-moderation-client.js'
import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../auth/traffic-limit.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') },
    { status, headers: { 'cache-control': 'no-store' } },
  )

async function authorizeCouponPermission(
  request: Request,
  principalUserId: string,
  action: 'coupon.create.own' | 'coupon.read.own',
): Promise<Response | null> {
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const permissionRequest = new Request(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action,
      resourceType: 'Coupon',
      resourceAttributes: { ownerId: principalUserId },
    }),
  })
  const response = await callW08Creator(permissionRequest, '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Coupon authorization unavailable')
  const value: unknown = await response.json().catch((): null => null)
  const decision = value && typeof value === 'object'
    ? (value as { data?: { decision?: unknown } }).data?.decision
    : undefined
  if (decision !== 'ALLOW') return errorResponse(403, 'PERMISSION_DENIED', 'Creator coupon permission required')
  return null
}

async function resolveActiveCreatorId(request: Request): Promise<string | Response> {
  const response = await callW08Creator(request, '/internal/creator/self', 'GET')
  if (!response.ok) return response
  const value: unknown = await response.json().catch((): null => null)
  const creatorId = value && typeof value === 'object'
    ? (value as { data?: { creatorId?: unknown } }).data?.creatorId
    : null
  if (typeof creatorId !== 'string' || !creatorId.trim() || creatorId.length > 256) {
    return errorResponse(503, 'CREATOR_IDENTITY_UNAVAILABLE', 'Creator identity unavailable')
  }
  return creatorId
}

async function readBoundedBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Coupon request is too large') }
  }
  if (!request.body) return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required') }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > 16_384) {
        await reader.cancel()
        return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Coupon request is too large') }
      }
      chunks.push(part.value)
    }
  } catch {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required') }
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  } catch {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required') }
  }
}

const exactKeys = (value: Record<string, unknown>, expected: readonly string[]) => {
  const keys = Object.keys(value).sort()
  const allowed = [...expected].sort()
  return keys.length === allowed.length && keys.every((key, index) => key === allowed[index])
}

function validateDefinitionBody(value: unknown, creatorId: string): {
  definition: Record<string, unknown>
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  scopeRef: string
  currency: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  if (!exactKeys(body, [
    'productType', 'scopeRef', 'currency', 'discount', 'minimumSubtotalMinor',
    'maximumRedemptions', 'perBuyerLimit', 'eligibleBuyerRules', 'refundPolicy', 'startsAt', 'endsAt',
  ])) return null
  if ((body.productType !== 'MEMBERSHIP_PLAN' && body.productType !== 'SINGLE_ARTICLE') ||
      typeof body.scopeRef !== 'string' ||
      (body.productType === 'MEMBERSHIP_PLAN' && !/^plan_[a-f0-9]{64}$/.test(body.scopeRef)) ||
      (body.productType === 'SINGLE_ARTICLE' && !/^aof_[a-f0-9]{64}$/.test(body.scopeRef)) ||
      typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
      typeof body.minimumSubtotalMinor !== 'number' || !Number.isSafeInteger(body.minimumSubtotalMinor) || body.minimumSubtotalMinor < 0 ||
      (body.maximumRedemptions !== null && (typeof body.maximumRedemptions !== 'number' || !Number.isSafeInteger(body.maximumRedemptions) || body.maximumRedemptions < 1)) ||
      typeof body.perBuyerLimit !== 'number' || !Number.isSafeInteger(body.perBuyerLimit) || body.perBuyerLimit < 1 || body.perBuyerLimit > 10_000 ||
      !body.eligibleBuyerRules || typeof body.eligibleBuyerRules !== 'object' || Array.isArray(body.eligibleBuyerRules) ||
      Object.keys(body.eligibleBuyerRules as Record<string, unknown>).length !== 0 ||
      body.refundPolicy !== 'NO_RESTORE' ||
      typeof body.startsAt !== 'string' || typeof body.endsAt !== 'string' ||
      !Number.isFinite(Date.parse(body.startsAt)) || !Number.isFinite(Date.parse(body.endsAt)) ||
      new Date(body.startsAt).toISOString() !== body.startsAt ||
      new Date(body.endsAt).toISOString() !== body.endsAt ||
      Date.parse(body.endsAt) <= Date.parse(body.startsAt)) return null

  if (!body.discount || typeof body.discount !== 'object' || Array.isArray(body.discount)) return null
  const discount = body.discount as Record<string, unknown>
  let discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  let discountValue: number
  if (discount.method === 'FIXED_AMOUNT' && exactKeys(discount, ['method', 'amountMinor']) &&
      typeof discount.amountMinor === 'number' && Number.isSafeInteger(discount.amountMinor) && discount.amountMinor > 0) {
    discountMethod = 'FIXED_AMOUNT'
    discountValue = discount.amountMinor
  } else if (discount.method === 'PERCENT_BPS' && exactKeys(discount, ['method', 'basisPoints']) &&
      typeof discount.basisPoints === 'number' && Number.isSafeInteger(discount.basisPoints) &&
      discount.basisPoints >= 1 && discount.basisPoints <= 9_999) {
    discountMethod = 'PERCENT_BPS'
    discountValue = discount.basisPoints
  } else return null

  return {
    definition: {
      issuerType: 'CREATOR',
      issuerId: creatorId,
      creatorId,
      productType: body.productType,
      scopeRef: body.scopeRef,
      currency: body.currency,
      discount,
      minimumSubtotalMinor: body.minimumSubtotalMinor,
      maximumRedemptions: body.maximumRedemptions,
      perBuyerLimit: body.perBuyerLimit,
      eligibleBuyerRules: body.eligibleBuyerRules,
      refundPolicy: body.refundPolicy,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
    },
    productType: body.productType,
    scopeRef: body.scopeRef,
    currency: body.currency,
    discountMethod,
    discountValue,
  }
}

async function couponIdentityFromIdempotencyKey(principalId: string, key: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(principalId + ':' + key),
  )
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return 'cpc_' + hex.slice(0, 32)
}

export async function GET(request: Request): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    const denied = await authorizeCouponPermission(request, principal.userId, 'coupon.read.own')
    if (denied) return denied
    const creatorId = await resolveActiveCreatorId(request)
    if (creatorId instanceof Response) return creatorId
    const url = new URL(request.url)
    if ([...url.searchParams.keys()].some((key) => key !== 'limit') ||
        (url.searchParams.has('limit') && url.searchParams.get('limit') !== '50')) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Coupon list query is invalid')
    }
    const response = await callW07Subscription({
      request,
      pathname: '/commerce/coupons?limit=50',
      method: 'GET',
      principal,
      verifiedCreatorId: creatorId,
    })
    if (!response.ok) return response
    const value: unknown = await response.clone().json().catch((): null => null)
    const data = value && typeof value === 'object' && !Array.isArray(value)
      ? (value as { data?: unknown }).data
      : null
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !Array.isArray((data as { items?: unknown }).items) ||
        (data as { items: unknown[] }).items.length > 50 ||
        (data as { items: unknown[] }).items.some((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return true
          const coupon = item as Record<string, unknown>
          return typeof coupon.couponId !== 'string' || !/^cpc_[a-f0-9]{32}$/.test(coupon.couponId) ||
            coupon.issuerType !== 'CREATOR' || coupon.issuerId !== creatorId ||
            !Number.isSafeInteger(coupon.version) || !Number.isSafeInteger(coupon.definitionVersion) ||
            !['DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED', 'REVOKED'].includes(String(coupon.status)) ||
            !['MEMBERSHIP_PLAN', 'SINGLE_ARTICLE'].includes(String(coupon.productType)) ||
            typeof coupon.scopeRef !== 'string' || typeof coupon.currency !== 'string' ||
            !['FIXED_AMOUNT', 'PERCENT_BPS'].includes(String(coupon.discountMethod)) ||
            !Number.isSafeInteger(coupon.discountValue) || typeof coupon.startsAt !== 'string' ||
            typeof coupon.endsAt !== 'string' || coupon.code !== null
        })) {
      return errorResponse(503, 'COUPON_RESPONSE_INVALID', 'Coupon list could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Coupon service unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('createCreatorCoupon')
    const denied = await authorizeCouponPermission(request, principal.userId, 'coupon.create.own')
    if (denied) return denied
    const creatorId = await resolveActiveCreatorId(request)
    if (creatorId instanceof Response) return creatorId

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(idempotencyKey)) {
      return errorResponse(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required')
    }
    const bodyResult = await readBoundedBody(request)
    if (bodyResult.ok === false) return bodyResult.response
    const validated = validateDefinitionBody(bodyResult.value, creatorId)
    if (!validated) return errorResponse(400, 'VALIDATION_FAILED', 'Coupon definition is invalid')

    const couponId = await couponIdentityFromIdempotencyKey(principal.userId, idempotencyKey)
    const eventId = 'evt_coupon_created_' + couponId
    const occurredAt = new Date().toISOString()
    let auditResponse: Response
    try {
      auditResponse = await callW06CouponOperationAudit({
        request,
        principal,
        body: {
          eventId,
          targetType: 'Coupon',
          targetId: couponId,
          couponId,
          couponVersion: 1,
          operation: 'CREATED',
          issuerType: 'CREATOR',
          productType: validated.productType,
          scopeRef: validated.scopeRef,
          currency: validated.currency,
          discountMethod: validated.discountMethod,
          discountValue: validated.discountValue,
          subtotalMinor: null,
          discountMinor: null,
          marketCode: null,
          orderId: null,
          occurredAt,
        },
      })
    } catch {
      return errorResponse(503, 'AUDIT_UNAVAILABLE', 'Coupon audit service unavailable')
    }
    const auditValue: unknown = await auditResponse.json().catch((): null => null)
    if ((auditResponse.status !== 200 && auditResponse.status !== 201) ||
        !auditValue || typeof auditValue !== 'object' ||
        (auditValue as { eventId?: unknown }).eventId !== eventId ||
        (auditValue as { targetId?: unknown }).targetId !== couponId ||
        (auditValue as { action?: unknown }).action !== 'coupon.definition.create_requested') {
      return errorResponse(503, 'AUDIT_UNAVAILABLE', 'Coupon audit was not durably confirmed')
    }

    const w07Response = await callW07Subscription({
      request,
      pathname: '/commerce/coupons',
      method: 'POST',
      principal,
      verifiedCreatorId: creatorId,
      body: { couponId, definition: validated.definition, w06AuditEventId: eventId },
    })
    if (!w07Response.ok) return w07Response
    const envelope: unknown = await w07Response.clone().json().catch((): null => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as { data?: Record<string, unknown>; requestId?: unknown }).data
      : undefined
    if (data?.couponId === couponId && data.replayed === true && data.codeAvailableOnce === false) {
      return errorResponse(409, 'COUPON_CODE_ALREADY_ISSUED', 'The one-time coupon code was already issued; create a new coupon with a new Idempotency-Key')
    }
    if (!data || data.couponId !== couponId || data.issuerType !== 'CREATOR' ||
        data.issuerId !== creatorId || data.status !== 'DRAFT' ||
        data.version !== 1 || data.definitionVersion !== 1 ||
        data.codeAvailableOnce !== true || typeof data.code !== 'string' ||
        !/^LR[A-F0-9]{48}$/.test(data.code) || data.replayed !== false) {
      return errorResponse(503, 'COUPON_RESPONSE_INVALID', 'Coupon creation result could not be verified')
    }
    return w07Response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W06ModerationClientError) return errorResponse(error.status, 'AUDIT_UNAVAILABLE', 'Coupon audit service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Coupon service unavailable')
  }
}
