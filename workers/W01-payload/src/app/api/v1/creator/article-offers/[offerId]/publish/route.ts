import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../../../auth/traffic-limit.js'
import { callW08Creator, W08CreatorClientError } from '../../../../../../../auth/w08-creator-client.js'
import { callW03Content, resolveCookieContentPrincipal, resolveVerifiedContentCreatorId, W03ContentClientError } from '../../../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../../../subscription/w07-subscription-client.js'

type RouteContext = { params: Promise<{ offerId: string }> }
const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } })

async function authorizePublish(request: Request, ownerId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers); headers.delete('host'); headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const response = await callW08Creator(new Request(request.url, {
    method: 'POST', headers,
    body: JSON.stringify({ action: 'article.offer.publish.own', resourceType: 'ArticleOffer', resourceAttributes: { ownerId } }),
  }), '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const envelope: unknown = await response.json().catch((): null => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: Record<string, unknown> }).data : undefined
  return data?.decision === 'ALLOW' && data.action === 'article.offer.publish.own' &&
    data.resourceType === 'ArticleOffer' && data.policyVersion === 'casl-l0-l8-v1' && data.layer === layer
    ? null : errorResponse(403, 'PERMISSION_DENIED', 'Single-article offer publication permission required')
}

/** Publication revalidates the current W03 article and relies on W07's exact W06 rights decision gate. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('publishArticleOffer')
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    if (!principal.layer || !/^L[34]$/.test(principal.layer)) return errorResponse(403, 'PERMISSION_DENIED', 'Creator permission required')
    const match = /^"lr-offer-v([1-9][0-9]*)"$/.exec(request.headers.get('If-Match')?.trim() ?? '')
    if (!match || !Number.isSafeInteger(Number(match[1]))) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid If-Match offer version is required')
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')

    const denied = await authorizePublish(request, principal.userId, principal.layer)
    if (denied) return denied
    const creatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (creatorId instanceof Response) return creatorId

    const currentResponse = await callW07Subscription({
      request, pathname: `/internal/article-offers/${encodeURIComponent(offerId)}`,
      method: 'GET', principal, verifiedCreatorId: creatorId,
    })
    if (!currentResponse.ok) return currentResponse
    const currentEnvelope: unknown = await currentResponse.json().catch((): null => null)
    const current = currentEnvelope && typeof currentEnvelope === 'object' && !Array.isArray(currentEnvelope)
      ? (currentEnvelope as { data?: Record<string, unknown> }).data : undefined
    const version = Number(match[1])
    const replayCandidate = current?.status === 'ACTIVE'
    if (!current || current.offerId !== offerId || current.creatorId !== creatorId ||
        (!replayCandidate && (!['RIGHTS_PENDING', 'READY_TO_PUBLISH'].includes(String(current.status)) || current.version !== version)) ||
        !current.offer || typeof current.offer !== 'object' ||
        typeof current.contentId !== 'string') {
      return errorResponse(412, 'PRECONDITION_FAILED', 'Article offer version or ownership changed')
    }

    const contentResponse = await callW03Content({
      request, pathname: `/internal/content/contents/${encodeURIComponent(current.contentId)}`,
      method: 'GET', principal, verifiedCreatorId: creatorId,
    })
    if (!contentResponse.ok) return contentResponse
    const contentEnvelope: unknown = await contentResponse.json().catch((): null => null)
    const content = contentEnvelope && typeof contentEnvelope === 'object' && !Array.isArray(contentEnvelope)
      ? contentEnvelope as Record<string, unknown> : undefined
    if (!content || content.id !== current.contentId || content.ownerUserId !== principal.userId ||
        content.creatorId !== creatorId || content.contentType !== 'article' ||
        content.state !== 'PUBLISHED' || content.accessMode !== 'MEMBERS_ONLY' ||
        !Number.isSafeInteger(content.version) ||
        (current.offer as Record<string, unknown>).contentVersion !== String(content.version)) {
      return errorResponse(412, 'CONTENT_VERSION_CHANGED', 'The article changed or is no longer eligible; revise the offer before publishing')
    }

    const response = await callW07Subscription({
      request, pathname: '/internal/article-offers/publish', method: 'POST',
      principal, verifiedCreatorId: creatorId,
      body: { offerId, expectedVersion: version },
    })
    if (!response.ok) return response
    const resultEnvelope: unknown = await response.clone().json().catch((): null => null)
    const result = resultEnvelope && typeof resultEnvelope === 'object' && !Array.isArray(resultEnvelope)
      ? (resultEnvelope as { data?: Record<string, unknown> }).data : undefined
    const expectedPublishedVersion = replayCandidate
      ? current.version
      : version + (current.status === 'RIGHTS_PENDING' ? 2 : 1)
    if (!result || result.offerId !== offerId || result.status !== 'ACTIVE' ||
        result.version !== expectedPublishedVersion || typeof result.rightsDecisionId !== 'string' ||
        !Number.isSafeInteger(result.rightsDecisionVersion)) {
      return errorResponse(503, 'ARTICLE_OFFER_RESPONSE_INVALID', 'Article offer publication result could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Canonical content could not be verified')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer publication unavailable')
  }
}

export const dynamic = 'force-dynamic'
