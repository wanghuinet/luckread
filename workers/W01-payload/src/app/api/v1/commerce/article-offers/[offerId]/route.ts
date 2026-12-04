import {
  TrafficLimitError,
  enforceW01WriteAccountRateLimit,
  enforceW01WriteEndpointRateLimit,
  enforceW01WriteRateLimit,
  rateLimitResponse,
} from '../../../../../../auth/traffic-limit.js'
import { callW08Creator, W08CreatorClientError } from '../../../../../../auth/w08-creator-client.js'
import { callW03Content, resolveCookieContentPrincipal, resolveVerifiedContentCreatorId, W03ContentClientError } from '../../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../../subscription/w07-subscription-client.js'

type RouteContext = { params: Promise<{ offerId: string }> }
const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } })

function isResponse(value: unknown): value is Response { return value instanceof Response }

async function readBoundedBody(request: Request): Promise<unknown | Response> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) return errorResponse(400, 'VALIDATION_FAILED', 'Article offer update is too large')
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON article offer update is required')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      byteLength += part.value.byteLength
      if (byteLength > 16_384) { await reader.cancel(); return errorResponse(400, 'VALIDATION_FAILED', 'Article offer update is too large') }
      chunks.push(part.value)
    }
  } catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON article offer update is required') }
  const bytes = new Uint8Array(byteLength); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON article offer update is required') }
}

async function authorizeUpdate(request: Request, ownerId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers); headers.delete('host'); headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const response = await callW08Creator(new Request(request.url, {
    method: 'POST', headers,
    body: JSON.stringify({ action: 'article.offer.update.own', resourceType: 'ArticleOffer', resourceAttributes: { ownerId } }),
  }), '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const envelope: unknown = await response.json().catch((): null => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: Record<string, unknown> }).data : undefined
  return data?.decision === 'ALLOW' && data.action === 'article.offer.update.own' &&
    data.resourceType === 'ArticleOffer' && data.policyVersion === 'casl-l0-l8-v1' && data.layer === layer
    ? null : errorResponse(403, 'PERMISSION_DENIED', 'Single-article offer update permission required')
}

async function readCanonicalArticle(request: Request, principal: { userId: string; layer: string | null; verified?: boolean },
  creatorId: string, contentId: string, expectedCreatorId: string): Promise<{ version: string } | Response> {
  const response = await callW03Content({
    request, pathname: `/internal/content/contents/${encodeURIComponent(contentId)}`,
    method: 'GET', principal, verifiedCreatorId: creatorId,
  })
  if (!response.ok) return response
  const value: unknown = await response.json().catch((): null => null)
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  if (!data || data.id !== contentId || data.ownerUserId !== principal.userId ||
      data.creatorId !== expectedCreatorId || data.contentType !== 'article' ||
      data.state !== 'PUBLISHED' || data.accessMode !== 'MEMBERS_ONLY' ||
      !Number.isSafeInteger(data.version) || Number(data.version) < 1) {
    return errorResponse(412, 'CONTENT_NOT_ELIGIBLE', 'The canonical article is no longer eligible for a single-purchase offer')
  }
  return { version: String(data.version) }
}

/** Public buyer read exposes only an active offer and its server-priced terms. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    const response = await callW07Subscription({
      request, pathname: `/commerce/article-offers/${encodeURIComponent(offerId)}`,
      method: 'GET', principal,
    })
    if (!response.ok) return response
    const envelope: unknown = await response.clone().json().catch((): null => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as { data?: Record<string, unknown> }).data : undefined
    const offer = data?.offer && typeof data.offer === 'object' && !Array.isArray(data.offer)
      ? data.offer as Record<string, unknown> : undefined
    if (!data || data.offerId !== offerId || data.status !== 'ACTIVE' ||
        typeof data.contentId !== 'string' || !data.contentId.trim() ||
        typeof data.creatorId !== 'string' || !data.creatorId.trim() ||
        !Number.isSafeInteger(data.currentVersion) || Number(data.currentVersion) < 1 ||
        !offer || offer.version !== data.currentVersion ||
        !Number.isSafeInteger(offer.priceMinor) || Number(offer.priceMinor) < 1 ||
        typeof offer.currency !== 'string' || !/^[A-Z]{3}$/.test(offer.currency) ||
        !Array.isArray(offer.territoryCodes) || offer.territoryCodes.length < 1 ||
        !offer.territoryCodes.every(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code))) {
      return errorResponse(503, 'ARTICLE_OFFER_RESPONSE_INVALID', 'Active article offer could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Article offer access unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer service unavailable')
  }
}

/** Revisions are bound to the current W03 article version, never to client-supplied content identity. */
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('reviseArticleOffer')
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    if (!principal.layer || !/^L[34]$/.test(principal.layer)) return errorResponse(403, 'PERMISSION_DENIED', 'Creator permission required')
    const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
    if (!/^"lr-offer-v[1-9][0-9]*"$/.test(ifMatch)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid If-Match offer version is required')
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
    const body = await readBoundedBody(request)
    if (isResponse(body)) return body
    if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid article offer update')
    const input = body as Record<string, unknown>
    const allowed = new Set(['priceMinor', 'currency', 'territoryCodes'])
    if (Object.keys(input).length !== allowed.size || Object.keys(input).some(key => !allowed.has(key)) ||
        !Number.isSafeInteger(input.priceMinor) || Number(input.priceMinor) < 1 ||
        typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency) ||
        !Array.isArray(input.territoryCodes) || input.territoryCodes.length < 1 || input.territoryCodes.length > 50 ||
        !input.territoryCodes.every(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code)) ||
        new Set(input.territoryCodes).size !== input.territoryCodes.length) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Article offer terms are invalid')
    }

    const denied = await authorizeUpdate(request, principal.userId, principal.layer)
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
    if (!current || current.offerId !== offerId || current.creatorId !== creatorId ||
        typeof current.contentId !== 'string' || !['DRAFT', 'RIGHTS_PENDING', 'READY_TO_PUBLISH'].includes(String(current.status))) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Editable article offer not found')
    }

    const canonical = await readCanonicalArticle(request, principal, creatorId, current.contentId, creatorId)
    if (canonical instanceof Response) return canonical
    return await callW07Subscription({
      request, pathname: `/internal/article-offers/${encodeURIComponent(offerId)}`,
      method: 'PUT', principal, verifiedCreatorId: creatorId,
      body: { contentVersion: canonical.version, priceMinor: input.priceMinor,
        currency: input.currency, territoryCodes: input.territoryCodes },
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Canonical content could not be verified')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer update unavailable')
  }
}

export const dynamic = 'force-dynamic'
