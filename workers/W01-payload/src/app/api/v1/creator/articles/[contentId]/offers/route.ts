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

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

async function readBoundedBody(request: Request): Promise<unknown | Response> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Article offer request is too large')
  }
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON article offer is required')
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
        return errorResponse(400, 'VALIDATION_FAILED', 'Article offer request is too large')
      }
      chunks.push(part.value)
    }
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON article offer is required')
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON article offer is required')
  }
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response
}

async function authorizeCreate(request: Request, ownerId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const response = await callW08Creator(new Request(request.url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'article.offer.create.own',
      resourceType: 'ArticleOffer',
      resourceAttributes: { ownerId },
    }),
  }), '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const envelope: unknown = await response.json().catch((): null => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: Record<string, unknown> }).data
    : undefined
  if (!data || data.decision !== 'ALLOW' || data.action !== 'article.offer.create.own' ||
      data.resourceType !== 'ArticleOffer' || data.policyVersion !== 'casl-l0-l8-v1' ||
      data.layer !== layer) {
    return errorResponse(403, 'PERMISSION_DENIED', 'Single-article offer creation permission required')
  }
  return null
}

/** Creator article offers use W01 -> W03/W08/W07; content identity and version are never client-authoritative. */
type RouteContext = { params: Promise<{ contentId: string }> }

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('createArticleOffer')

    if (!principal.layer || !/^L[34]$/.test(principal.layer)) {
      return errorResponse(403, 'PERMISSION_DENIED', 'Creator permission required')
    }
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
      return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
    }

    const { contentId } = await context.params
    if (typeof contentId !== 'string' || !contentId.trim() || contentId.length > 256) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article not found')
    const body = await readBoundedBody(request)
    if (isResponse(body)) return body
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid article offer')
    }
    const input = body as Record<string, unknown>
    const allowed = new Set(['priceMinor', 'currency', 'territoryCodes'])
    if (Object.keys(input).length !== allowed.size || Object.keys(input).some(key => !allowed.has(key)) ||
        !Number.isSafeInteger(input.priceMinor) || Number(input.priceMinor) < 1 ||
        typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency) ||
        !Array.isArray(input.territoryCodes) || input.territoryCodes.length < 1 ||
        input.territoryCodes.length > 50 ||
        !input.territoryCodes.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(code))) ||
        new Set(input.territoryCodes).size !== input.territoryCodes.length) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Article offer terms are invalid')
    }

    const denied = await authorizeCreate(request, principal.userId, principal.layer)
    if (denied) return denied

    const creatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (creatorId instanceof Response) return creatorId
    const canonicalResponse = await callW03Content({
      request,
      pathname: `/internal/content/contents/${encodeURIComponent(contentId)}`,
      method: 'GET',
      principal,
      verifiedCreatorId: creatorId,
    })
    if (!canonicalResponse.ok) return canonicalResponse
    const canonicalEnvelope: unknown = await canonicalResponse.json().catch((): null => null)
    const canonical = canonicalEnvelope && typeof canonicalEnvelope === 'object' && !Array.isArray(canonicalEnvelope)
      ? canonicalEnvelope as Record<string, unknown>
      : undefined
    if (!canonical || canonical.id !== contentId ||
        canonical.ownerUserId !== principal.userId ||
        canonical.creatorId !== creatorId ||
        canonical.contentType !== 'article' ||
        canonical.state !== 'PUBLISHED' ||
        canonical.accessMode !== 'MEMBERS_ONLY' ||
        typeof canonical.ipId !== 'string' || !canonical.ipId.trim() ||
        !Number.isSafeInteger(canonical.version) || Number(canonical.version) < 1) {
      return errorResponse(412, 'CONTENT_NOT_ELIGIBLE', 'Only the creator-owned published member article can be offered for single purchase')
    }

    const response = await callW07Subscription({
      request,
      pathname: '/internal/article-offers',
      method: 'POST',
      principal,
      verifiedCreatorId: creatorId,
      body: {
        contentId,
        contentVersion: String(canonical.version),
        ipId: canonical.ipId,
        priceMinor: Number(input.priceMinor),
        currency: input.currency,
        territoryCodes: input.territoryCodes,
      },
    })
    if (!response.ok) return response
    const result: unknown = await response.clone().json().catch((): null => null)
    const data = result && typeof result === 'object' && !Array.isArray(result)
      ? (result as { data?: Record<string, unknown> }).data
      : undefined
    const offer = data?.offer && typeof data.offer === 'object' && !Array.isArray(data.offer)
      ? data.offer as Record<string, unknown> : undefined
    if (!data || typeof data.offerId !== 'string' || !/^aof_[a-f0-9]{64}$/.test(data.offerId) ||
        data.contentId !== contentId || data.creatorId !== creatorId ||
        !['DRAFT', 'RIGHTS_PENDING', 'READY_TO_PUBLISH', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'EXPIRED', 'REVOKED', 'WITHDRAWN'].includes(String(data.status)) ||
        !Number.isSafeInteger(data.currentVersion) || Number(data.currentVersion) < 1 ||
        !Number.isSafeInteger(data.version) || Number(data.version) < 1 ||
        !offer || !Number.isSafeInteger(offer.version) || Number(offer.version) < 1 ||
        offer.contentVersion !== String(canonical.version)) {
      return errorResponse(503, 'ARTICLE_OFFER_RESPONSE_INVALID', 'Article offer result could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Canonical content could not be verified')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer service unavailable')
  }
}

export const dynamic = 'force-dynamic'
