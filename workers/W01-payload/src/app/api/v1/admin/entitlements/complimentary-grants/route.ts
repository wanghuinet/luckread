import {
  callW07Subscription,
  W07SubscriptionClientError,
} from '../../../../../../subscription/w07-subscription-client.js'
import {
  callW08Creator,
  creatorServiceUnavailable,
} from '../../../../../../auth/w08-creator-client.js'
import { readBoundedJson } from '../../../../../../platform/http/bounded-json.js'
import { resolveCookieContentPrincipal } from '../../../../../../content/w03-content-client.js'
import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'

const jsonError = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

async function post(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Complimentary entitlement service unavailable')
  }
  const principal = await resolveCookieContentPrincipal(request)
  if (principal instanceof Response) return principal
  if (!principal.userId || !principal.layer) return jsonError(401, 'UNAUTHENTICATED', 'Authentication required')
  try {
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('grantComplimentaryEntitlement')
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Complimentary entitlement service unavailable')
  }
  if (!['L7', 'L8'].includes(principal.layer)) return jsonError(403, 'PERMISSION_DENIED', 'Permission denied')
  const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!idempotencyKey || idempotencyKey.length > 128) return jsonError(400, 'VALIDATION_FAILED', 'Idempotency-Key is required')

  const parsed = await readBoundedJson(request, 16_384, jsonError)
  if (parsed.ok === false) return parsed.response
  if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
    return jsonError(400, 'VALIDATION_FAILED', 'Invalid complimentary grant request')
  }
  const body = parsed.value as Record<string, unknown>
  const allowed = new Set(['beneficiaryId', 'creatorId', 'entitlementKey', 'expiresAt', 'reason'])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some(key => !allowed.has(key)) ||
      typeof body.beneficiaryId !== 'string' || typeof body.creatorId !== 'string' ||
      typeof body.entitlementKey !== 'string' || typeof body.expiresAt !== 'string' ||
      typeof body.reason !== 'string') {
    return jsonError(400, 'VALIDATION_FAILED', 'Invalid complimentary grant request')
  }

  let authorization: Response
  try {
    authorization = await callW08Creator(
      new Request(request.url, {
        method: 'POST',
        headers: new Headers(request.headers),
        body: JSON.stringify({ action: 'entitlement.grant.complimentary', resourceType: 'EntitlementGrant' }),
      }),
      '/internal/authz/check-permission',
      'POST',
    )
  } catch (error) {
    return creatorServiceUnavailable(error)
  }
  if (!authorization.ok) return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  const payload: unknown = await authorization.json().catch((): null => null)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }
  const decision = payload as Record<string, unknown>
  if (decision.decision === 'DENY') return jsonError(403, 'PERMISSION_DENIED', 'Permission denied')
  if (decision.decision !== 'ALLOW' ||
      decision.action !== 'entitlement.grant.complimentary' ||
      decision.resourceType !== 'EntitlementGrant' ||
      decision.policyVersion !== 'casl-l0-l8-v1' ||
      decision.layer !== principal.layer) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }

  try {
    return await callW07Subscription({
      request,
      pathname: '/internal/entitlements/complimentary-grants',
      method: 'POST',
      principal,
      body,
    })
  } catch (error) {
    if (error instanceof W07SubscriptionClientError) {
      return jsonError(error.status, error.code, 'Complimentary entitlement service unavailable')
    }
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Complimentary entitlement service unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  return post(request)
}

export async function GET(): Promise<Response> {
  return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
}

export const dynamic = 'force-dynamic'
