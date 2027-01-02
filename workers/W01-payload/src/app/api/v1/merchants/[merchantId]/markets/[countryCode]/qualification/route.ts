import { callW08Creator, W08CreatorClientError } from '../../../../../../../../auth/w08-creator-client.js'
import { callW07Subscription, resolveCookieSubscriptionPrincipal, W07SubscriptionClientError } from '../../../../../../../../subscription/w07-subscription-client.js'
import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../../../auth/traffic-limit.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status,
    headers: { 'cache-control': 'no-store' },
  })

async function authorize(request: Request, userId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers)
  headers.delete('content-length')
  headers.set('content-type', 'application/json')
  const authRequest = new Request(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'merchant.market.qualify.own',
      resourceType: 'MerchantMarket',
      resourceAttributes: { ownerId: userId },
    }),
  })

  let response: Response
  try {
    response = await callW08Creator(authRequest, '/internal/authz/check-permission', 'POST')
  } catch {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const value: unknown = await response.json().catch((): null => null)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  const decision = value as {
    decision?: unknown
    action?: unknown
    resourceType?: unknown
    policyVersion?: unknown
    layer?: unknown
  }
  if (decision.decision !== 'ALLOW') return errorResponse(403, 'PERMISSION_DENIED', 'Market qualification permission required')
  if (
    decision.action !== 'merchant.market.qualify.own' ||
    decision.resourceType !== 'MerchantMarket' ||
    decision.policyVersion !== 'casl-l0-l8-v1' ||
    decision.layer !== layer
  ) {
    return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  }
  return null
}

async function readBody(request: Request): Promise<unknown | Response> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null && !/^\d+$/.test(declaredLength)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required')
  }
  const length = declaredLength === null ? 0 : Number(declaredLength)
  if (!Number.isSafeInteger(length) || length > 16384) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Qualification request is too large')
  }
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required')

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 16384) {
        await reader.cancel()
        return errorResponse(400, 'VALIDATION_FAILED', 'Qualification request is too large')
      }
      chunks.push(part.value)
    }
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required')
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required')
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ merchantId: string; countryCode: string }> },
): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('qualifyMerchantMarket')

    const { merchantId, countryCode } = await context.params
    if (!/^mrc_[A-Za-z0-9]{26}$/.test(merchantId) || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(countryCode)) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Market not found')
    }
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(request.headers.get('Idempotency-Key')?.trim() ?? '')) {
      return errorResponse(428, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
    }

    const denied = await authorize(request, principal.userId, principal.layer ?? '')
    if (denied) return denied

    const creatorResponse = await callW08Creator(request, '/internal/creator/self', 'GET')
    if (!creatorResponse.ok) return errorResponse(503, 'CREATOR_IDENTITY_UNAVAILABLE', 'Creator identity unavailable')
    const envelope: unknown = await creatorResponse.json().catch((): null => null)
    const creatorId =
      envelope && typeof envelope === 'object' && !Array.isArray(envelope)
        ? (envelope as { data?: { creatorId?: unknown } }).data?.creatorId
        : undefined
    if (typeof creatorId !== 'string' || !creatorId.trim() || creatorId.length > 128) {
      return errorResponse(403, 'CREATOR_REQUIRED', 'An active creator identity is required')
    }

    const body = await readBody(request)
    if (body instanceof Response) return body
    return await callW07Subscription({
      request,
      pathname: '/merchant/' + encodeURIComponent(merchantId) + '/markets/' + encodeURIComponent(countryCode) + '/qualification',
      method: 'POST',
      principal,
      verifiedCreatorId: creatorId,
      body,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) {
      return errorResponse(error.status, error.code, 'Market qualification unavailable')
    }
    if (error instanceof W08CreatorClientError) {
      return errorResponse(error.status, 'CREATOR_SERVICE_UNAVAILABLE', 'Creator authorization unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market qualification unavailable')
  }
}

export const dynamic = 'force-dynamic'
