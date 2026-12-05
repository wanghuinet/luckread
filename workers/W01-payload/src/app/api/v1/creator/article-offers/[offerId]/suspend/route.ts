import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../../../auth/traffic-limit.js'
import { callW08Creator, W08CreatorClientError } from '../../../../../../../auth/w08-creator-client.js'
import { resolveCookieContentPrincipal, resolveVerifiedContentCreatorId } from '../../../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../../../subscription/w07-subscription-client.js'

type RouteContext = { params: Promise<{ offerId: string }> }
const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } })

async function authorizeSuspend(request: Request, userId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers); headers.delete('host'); headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const response = await callW08Creator(new Request(request.url, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'article.offer.suspend.own', resourceType: 'ArticleOffer',
      resourceAttributes: { ownerId: userId },
    }),
  }), '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const envelope: unknown = await response.json().catch((): null => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: Record<string, unknown> }).data : undefined
  return data?.decision === 'ALLOW' && data.action === 'article.offer.suspend.own' &&
    data.resourceType === 'ArticleOffer' && data.policyVersion === 'casl-l0-l8-v1' && data.layer === layer
    ? null : errorResponse(403, 'PERMISSION_DENIED', 'Article offer suspension permission required')
}

async function readBoundedBody(request: Request): Promise<unknown | Response> {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(length) && length > 4096) return errorResponse(400, 'VALIDATION_FAILED', 'Suspension request is too large')
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON suspension reason is required')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 4096) { await reader.cancel(); return errorResponse(400, 'VALIDATION_FAILED', 'Suspension request is too large') }
      chunks.push(part.value)
    }
  } catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON suspension reason is required') }
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON suspension reason is required') }
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('suspendArticleOffer')
    if (!principal.layer || !/^L[34]$/.test(principal.layer)) return errorResponse(403, 'PERMISSION_DENIED', 'Creator permission required')
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
    const match = /^"lr-offer-v([1-9][0-9]*)"$/.exec(request.headers.get('If-Match')?.trim() ?? '')
    if (!match || !Number.isSafeInteger(Number(match[1]))) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid If-Match offer version is required')
    const body = await readBoundedBody(request)
    if (body instanceof Response) return body
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body as Record<string, unknown>).length !== 1 ||
        typeof (body as Record<string, unknown>).reasonCode !== 'string' ||
        !/^[A-Za-z0-9._-]{1,128}$/.test((body as Record<string, unknown>).reasonCode as string)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'A valid suspension reason code is required')
    }
    const denied = await authorizeSuspend(request, principal.userId, principal.layer)
    if (denied) return denied
    const creatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (creatorId instanceof Response) return creatorId
    const response = await callW07Subscription({
      request, pathname: `/internal/article-offers/${encodeURIComponent(offerId)}/suspend`,
      method: 'POST', principal, verifiedCreatorId: creatorId,
      body: { expectedVersion: Number(match[1]), reasonCode: (body as Record<string, unknown>).reasonCode },
    })
    if (!response.ok) return response
    const envelope: unknown = await response.clone().json().catch((): null => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as { data?: Record<string, unknown> }).data : undefined
    if (!data || data.offerId !== offerId || data.status !== 'SUSPENDED' ||
        !Number.isSafeInteger(data.version) || Number(data.version) < Number(match[1]) + 1) {
      return errorResponse(503, 'ARTICLE_OFFER_RESPONSE_INVALID', 'Suspension result could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer suspension unavailable')
  }
}

export const dynamic = 'force-dynamic'
