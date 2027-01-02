import {
  callW07Subscription,
  resolveCookieSubscriptionPrincipal,
  W07SubscriptionClientError,
} from '../../../../../../subscription/w07-subscription-client.js'
import { callW08Creator, W08CreatorClientError } from '../../../../../../auth/w08-creator-client.js'
import { callW06CouponOperationAudit, W06ModerationClientError } from '../../../../../../moderation/w06-moderation-client.js'
import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'

type CouponOperation = 'REVISED' | 'PUBLISHED' | 'SUSPENDED' | 'REVOKED'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') },
    { status, headers: { 'cache-control': 'no-store' } },
  )

async function authorizeCouponPermission(
  request: Request,
  principalUserId: string,
  action: 'coupon.read.own' | 'coupon.update.own' | 'coupon.publish.own' | 'coupon.suspend.own' | 'coupon.revoke.own',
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

async function readBody(request: Request): Promise<Record<string, unknown> | Response> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > 16_384) return errorResponse(400, 'VALIDATION_FAILED', 'Coupon request is too large')
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required')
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
        return errorResponse(400, 'VALIDATION_FAILED', 'Coupon request is too large')
      }
      chunks.push(part.value)
    }
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required')
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required')
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON coupon body is required')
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
      issuerType: 'CREATOR', issuerId: creatorId, creatorId,
      productType: body.productType, scopeRef: body.scopeRef, currency: body.currency,
      discount, minimumSubtotalMinor: body.minimumSubtotalMinor,
      maximumRedemptions: body.maximumRedemptions, perBuyerLimit: body.perBuyerLimit,
      eligibleBuyerRules: body.eligibleBuyerRules, refundPolicy: body.refundPolicy,
      startsAt: body.startsAt, endsAt: body.endsAt,
    },
    productType: body.productType,
    scopeRef: body.scopeRef,
    currency: body.currency,
    discountMethod,
    discountValue,
  }
}

async function eventIdFor(
  principalId: string,
  couponId: string,
  operation: string,
  idempotencyKey: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(principalId + ':' + couponId + ':' + operation + ':' + idempotencyKey),
  )
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return 'evt_coupon_' + operation.toLowerCase() + '_' + couponId + '_' + hex.slice(0, 16)
}

function validCurrentCoupon(data: Record<string, unknown>, couponId: string, creatorId: string): boolean {
  return data.couponId === couponId &&
    data.issuerType === 'CREATOR' && data.issuerId === creatorId &&
    Number.isSafeInteger(data.version) && (data.version as number) >= 1 &&
    Number.isSafeInteger(data.definitionVersion) && (data.definitionVersion as number) >= 1 &&
    (data.status === 'DRAFT' || data.status === 'PUBLISHED' || data.status === 'SUSPENDED' || data.status === 'EXPIRED' || data.status === 'REVOKED') &&
    (data.productType === 'MEMBERSHIP_PLAN' || data.productType === 'SINGLE_ARTICLE') &&
    typeof data.scopeRef === 'string' && typeof data.currency === 'string' &&
    (data.discountMethod === 'FIXED_AMOUNT' || data.discountMethod === 'PERCENT_BPS') &&
    Number.isSafeInteger(data.discountValue) &&
    Number.isSafeInteger(data.minimumSubtotalMinor) &&
    (data.maximumRedemptions === null || Number.isSafeInteger(data.maximumRedemptions)) &&
    Number.isSafeInteger(data.perBuyerLimit) &&
    typeof data.startsAt === 'string' && typeof data.endsAt === 'string' &&
    data.refundPolicy === 'NO_RESTORE'
}

async function getCurrentCoupon(
  request: Request,
  principal: Awaited<ReturnType<typeof resolveCookieSubscriptionPrincipal>> extends infer T ? Exclude<T, Response> : never,
  creatorId: string,
  couponId: string,
): Promise<Record<string, unknown> | Response> {
  const response = await callW07Subscription({
    request,
    pathname: '/commerce/coupons/' + couponId,
    method: 'GET',
    principal,
    verifiedCreatorId: creatorId,
  })
  if (!response.ok) return response
  const value: unknown = await response.json().catch((): null => null)
  const data = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as { data?: unknown }).data
    : null
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !validCurrentCoupon(data as Record<string, unknown>, couponId, creatorId)) {
    return errorResponse(503, 'COUPON_RESPONSE_INVALID', 'Coupon details could not be verified')
  }
  return data as Record<string, unknown>
}

export async function GET(request: Request, context: { params: Promise<{ couponId: string }> }): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const { couponId } = await context.params
    if (!/^cpc_[a-f0-9]{32}$/.test(couponId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Coupon not found')
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    const denied = await authorizeCouponPermission(request, principal.userId, 'coupon.read.own')
    if (denied) return denied
    const creatorId = await resolveActiveCreatorId(request)
    if (creatorId instanceof Response) return creatorId
    const current = await getCurrentCoupon(request, principal, creatorId, couponId)
    if (current instanceof Response) return current
    const etag = '"coupon-definition-v' + String(current.definitionVersion) + '"'
    return Response.json({ data: current, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, {
      headers: { 'cache-control': 'no-store', ETag: etag },
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Coupon service unavailable')
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ couponId: string }> },
): Promise<Response> {
  return mutateCoupon(request, context, 'REVISED')
}

export async function POST(
  request: Request,
  context: { params: Promise<{ couponId: string }> },
): Promise<Response> {
  const action = new URL(request.url).pathname.split('/').pop()
  if (action !== 'publish' && action !== 'suspend' && action !== 'revoke') {
    return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Coupon lifecycle action is invalid')
  }
  const operation: CouponOperation = action === 'publish' ? 'PUBLISHED'
    : action === 'suspend' ? 'SUSPENDED' : 'REVOKED'
  return mutateCoupon(request, context, operation)
}

async function mutateCoupon(
  request: Request,
  context: { params: Promise<{ couponId: string }> },
  operation: CouponOperation,
): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const { couponId } = await context.params
    if (!/^cpc_[a-f0-9]{32}$/.test(couponId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Coupon not found')
    const actionByOperation: Record<CouponOperation, 'coupon.update.own' | 'coupon.publish.own' | 'coupon.suspend.own' | 'coupon.revoke.own'> = {
      REVISED: 'coupon.update.own',
      PUBLISHED: 'coupon.publish.own',
      SUSPENDED: 'coupon.suspend.own',
      REVOKED: 'coupon.revoke.own',
    }
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('mutateCoupon.' + operation.toLowerCase())
    const denied = await authorizeCouponPermission(request, principal.userId, actionByOperation[operation])
    if (denied) return denied
    const creatorId = await resolveActiveCreatorId(request)
    if (creatorId instanceof Response) return creatorId
    const current = await getCurrentCoupon(request, principal, creatorId, couponId)
    if (current instanceof Response) return current

    const body = await readBody(request)
    if (body instanceof Response) return body
    const expectedVersion = body.expectedVersion
    if (!Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 1) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Coupon definition version is invalid')
    }
    const expectedVersionNumber = expectedVersion as number
    const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
    if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match is required to change a coupon')
    if (ifMatch !== '"coupon-definition-v' + String(expectedVersionNumber) + '"') {
      return errorResponse(412, 'PRECONDITION_FAILED', 'Coupon definition version does not match If-Match')
    }
    const isExactReplay = expectedVersionNumber + 1 === current.definitionVersion
    if (expectedVersionNumber !== current.definitionVersion && !isExactReplay) {
      return errorResponse(409, 'CONFLICT', 'Coupon definition version changed')
    }
    let nextTerms: {
      definition?: Record<string, unknown>
      productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
      scopeRef: string
      currency: string
      discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
      discountValue: number
    }
    if (operation === 'REVISED') {
      if (!exactKeys(body, ['expectedVersion', 'definition'])) return errorResponse(400, 'VALIDATION_FAILED', 'Coupon revision body is invalid')
      const validated = validateDefinitionBody(body.definition, creatorId)
      if (!validated) return errorResponse(400, 'VALIDATION_FAILED', 'Coupon definition is invalid')
      nextTerms = validated
    } else {
      if (!exactKeys(body, ['expectedVersion'])) return errorResponse(400, 'VALIDATION_FAILED', 'Coupon lifecycle body is invalid')
      nextTerms = {
        productType: current.productType as 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE',
        scopeRef: current.scopeRef as string,
        currency: current.currency as string,
        discountMethod: current.discountMethod as 'FIXED_AMOUNT' | 'PERCENT_BPS',
        discountValue: current.discountValue as number,
      }
    }

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(idempotencyKey)) {
      return errorResponse(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required')
    }
    const eventId = await eventIdFor(principal.userId, couponId, operation, idempotencyKey)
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
          couponVersion: operation === 'REVISED'
            ? (isExactReplay ? current.version as number : (current.version as number) + 1)
            : current.version as number,
          operation,
          issuerType: 'CREATOR',
          productType: nextTerms.productType,
          scopeRef: nextTerms.scopeRef,
          currency: nextTerms.currency,
          discountMethod: nextTerms.discountMethod,
          discountValue: nextTerms.discountValue,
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
    const expectedAuditAction = operation === 'REVISED' ? 'coupon.definition.revise_requested'
      : operation === 'PUBLISHED' ? 'coupon.definition.publish_requested'
        : operation === 'SUSPENDED' ? 'coupon.definition.suspend_requested'
          : 'coupon.definition.revoke_requested'
    if ((auditResponse.status !== 200 && auditResponse.status !== 201) ||
        !auditValue || typeof auditValue !== 'object' ||
        (auditValue as { eventId?: unknown }).eventId !== eventId ||
        (auditValue as { targetId?: unknown }).targetId !== couponId ||
        (auditValue as { action?: unknown }).action !== expectedAuditAction) {
      return errorResponse(503, 'AUDIT_UNAVAILABLE', 'Coupon audit was not durably confirmed')
    }

    const w07Response = await callW07Subscription({
      request,
      pathname: operation === 'REVISED'
        ? '/commerce/coupons/' + couponId
        : '/commerce/coupons/' + couponId + '/' + operation.toLowerCase(),
      method: operation === 'REVISED' ? 'PATCH' : 'POST',
      principal,
      verifiedCreatorId: creatorId,
      body: operation === 'REVISED'
        ? { expectedVersion, definition: nextTerms.definition, w06AuditEventId: eventId }
        : { expectedVersion, w06AuditEventId: eventId },
    })
    if (!w07Response.ok) return w07Response
    const envelope: unknown = await w07Response.clone().json().catch((): null => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as { data?: Record<string, unknown> }).data
      : undefined
    const expectedStatus = operation === 'REVISED' ? current.status
      : operation === 'PUBLISHED' ? 'PUBLISHED'
        : operation === 'SUSPENDED' ? 'SUSPENDED' : 'REVOKED'
    if (!data || data.couponId !== couponId || data.issuerId !== creatorId ||
        data.status !== expectedStatus ||
        !Number.isSafeInteger(data.version) ||
        data.definitionVersion !== expectedVersionNumber + 1 ||
        (operation === 'REVISED' && data.version !== (isExactReplay ? current.version : (current.version as number) + 1))) {
      return errorResponse(503, 'COUPON_RESPONSE_INVALID', 'Coupon lifecycle result could not be verified')
    }
    const responseHeaders = new Headers(w07Response.headers)
    responseHeaders.set('ETag', '"coupon-definition-v' + String(data.definitionVersion) + '"')
    return new Response(w07Response.body, {
      status: w07Response.status,
      statusText: w07Response.statusText,
      headers: responseHeaders,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W06ModerationClientError) return errorResponse(error.status, 'AUDIT_UNAVAILABLE', 'Coupon audit service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Coupon service unavailable')
  }
}
