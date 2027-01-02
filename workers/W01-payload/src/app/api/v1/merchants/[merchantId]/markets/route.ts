import { callW08Creator, W08CreatorClientError } from '../../../../../../auth/w08-creator-client.js'
import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
import {
  callW07Subscription,
  resolveCookieSubscriptionPrincipal,
  W07SubscriptionClientError,
} from '../../../../../../subscription/w07-subscription-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })

type BodyReadResult = { ok: true; value: unknown } | { ok: false; response: Response }

async function readBoundedBody(request: Request): Promise<BodyReadResult> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Market declaration body is too large') }
  }
  if (!request.body) return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required') }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      byteLength += part.value.byteLength
      if (byteLength > 16_384) {
        await reader.cancel()
        return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Market declaration body is too large') }
      }
      chunks.push(part.value)
    }
  } catch {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required') }
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  } catch {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required') }
  }
}

async function authorizeMarketAccess(request: Request, userId: string, layer: string, action: 'merchant.market.declare.own' | 'merchant.market.read.own'): Promise<Response | null> {
  let response: Response
  try {
    const authorizationRequest = new Request(request.url, {
      method: 'POST',
      headers: new Headers(request.headers),
      body: JSON.stringify({
        action,
        resourceType: 'MerchantMarket',
        resourceAttributes: { ownerId: userId },
      }),
    })
    response = await callW08Creator(authorizationRequest, '/internal/authz/check-permission', 'POST')
  } catch {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const value: unknown = await response.json().catch((): null => null)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  const decision = value as { decision?: unknown; action?: unknown; resourceType?: unknown; policyVersion?: unknown; layer?: unknown }
  if (decision.decision !== 'ALLOW') return errorResponse(403, 'PERMISSION_DENIED', 'Market access permission required')
  if (decision.action !== action ||
      decision.resourceType !== 'MerchantMarket' ||
      decision.policyVersion !== 'casl-l0-l8-v1' || decision.layer !== layer) {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  return null
}

export async function PUT(request: Request, context: { params: Promise<{ merchantId: string }> }): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('declareMerchantMarkets')
    const merchantId = (await context.params).merchantId
    if (!/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Merchant not found')
    }
    if (request.method === 'PUT' && !request.headers.get('Idempotency-Key')?.trim()) {
      return errorResponse(428, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
    }
    if (request.method !== 'GET' && request.method !== 'PUT') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, PUT' } })
    }
    const denied = await authorizeMarketAccess(request, principal.userId, principal.layer ?? '', request.method === 'GET' ? 'merchant.market.read.own' : 'merchant.market.declare.own')
    if (denied) return denied
    const creatorResponse = await callW08Creator(request, '/internal/creator/self', 'GET')
    if (!creatorResponse.ok) return errorResponse(503, 'CREATOR_IDENTITY_UNAVAILABLE', 'Creator identity unavailable')
    const creatorEnvelope: unknown = await creatorResponse.json().catch((): null => null)
    const creatorId = creatorEnvelope && typeof creatorEnvelope === 'object' && !Array.isArray(creatorEnvelope)
      ? (creatorEnvelope as { data?: { creatorId?: unknown } }).data?.creatorId
      : undefined
    if (typeof creatorId !== 'string' || !creatorId.trim() || creatorId.length > 128) {
      return errorResponse(403, 'CREATOR_REQUIRED', 'An active creator identity is required')
    }
    const bodyResult = await readBoundedBody(request)
    if (bodyResult.ok === false) return bodyResult.response
    return await callW07Subscription({
      request,
      pathname: '/merchant/' + encodeURIComponent(merchantId) + '/markets',
      method: 'PUT',
      principal,
      verifiedCreatorId: creatorId,
      body: bodyResult.value,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, 'Market declaration unavailable')
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market declaration unavailable')
  }
}


export async function GET(request: Request, context: { params: Promise<{ merchantId: string }> }): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    const merchantId = (await context.params).merchantId
    if (!/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Merchant not found')
    }
    const denied = await authorizeMarketAccess(request, principal.userId, principal.layer ?? '', 'merchant.market.read.own')
    if (denied) return denied
    const creatorResponse = await callW08Creator(request, '/internal/creator/self', 'GET')
    if (!creatorResponse.ok) return errorResponse(503, 'CREATOR_IDENTITY_UNAVAILABLE', 'Creator identity unavailable')
    const creatorEnvelope: unknown = await creatorResponse.json().catch((): null => null)
    const creatorId = creatorEnvelope && typeof creatorEnvelope === 'object' && !Array.isArray(creatorEnvelope)
      ? (creatorEnvelope as { data?: { creatorId?: unknown } }).data?.creatorId
      : undefined
    if (typeof creatorId !== 'string' || !creatorId.trim() || creatorId.length > 128) {
      return errorResponse(403, 'CREATOR_REQUIRED', 'An active creator identity is required')
    }
    return await callW07Subscription({
      request,
      pathname: '/merchant/' + encodeURIComponent(merchantId) + '/markets',
      method: 'GET',
      principal,
      verifiedCreatorId: creatorId,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, 'Market declaration unavailable')
    if (error instanceof W08CreatorClientError) return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market declaration unavailable')
  }
}

export const dynamic = 'force-dynamic'
