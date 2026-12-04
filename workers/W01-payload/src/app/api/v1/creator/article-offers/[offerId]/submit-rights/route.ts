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
import { callW06Moderation, W06ModerationClientError } from '../../../../../../../moderation/w06-moderation-client.js'

type RouteContext = { params: Promise<{ offerId: string }> }
const W06_RIGHTS_BASIS: Record<string, string> = {
  OWNERSHIP: 'AUTHORSHIP',
  EXCLUSIVE_RIGHTS: 'EXCLUSIVE_LICENSE',
  NON_EXCLUSIVE_RIGHTS: 'NON_EXCLUSIVE_LICENSE',
  AGENCY_AUTHORITY: 'ASSIGNMENT',
  CONTRACTUAL_AUTHORITY: 'OTHER_DOCUMENTED_BASIS',
}
const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } })

async function readBoundedBody(request: Request): Promise<unknown | Response> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) return errorResponse(400, 'VALIDATION_FAILED', 'Rights submission is too large')
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON rights submission is required')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.byteLength
      if (size > 16_384) { await reader.cancel(); return errorResponse(400, 'VALIDATION_FAILED', 'Rights submission is too large') }
      chunks.push(part.value)
    }
  } catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON rights submission is required') }
  const bytes = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  catch { return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON rights submission is required') }
}

async function authorizeRightsSubmit(request: Request, userId: string, layer: string): Promise<Response | null> {
  const headers = new Headers(request.headers); headers.delete('host'); headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  const response = await callW08Creator(new Request(request.url, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'rights_commercial_license.submit',
      resourceType: 'RightsCommercialLicenseRequest',
      resourceAttributes: { ownerId: userId },
    }),
  }), '/internal/authz/check-permission', 'POST')
  if (!response.ok) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization unavailable')
  const envelope: unknown = await response.json().catch((): null => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: Record<string, unknown> }).data : undefined
  return data?.decision === 'ALLOW' && data.action === 'rights_commercial_license.submit' &&
    data.resourceType === 'RightsCommercialLicenseRequest' && data.policyVersion === 'casl-l0-l8-v1' &&
    data.layer === layer ? null : errorResponse(403, 'PERMISSION_DENIED', 'Commercial rights submission permission required')
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('submitSingleArticleRights')
    if (!principal.layer || !/^L[34]$/.test(principal.layer)) return errorResponse(403, 'PERMISSION_DENIED', 'Creator permission required')
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid Idempotency-Key is required')
    const match = /^"lr-offer-v([1-9][0-9]*)"$/.exec(request.headers.get('If-Match')?.trim() ?? '')
    if (!match || !Number.isSafeInteger(Number(match[1]))) return errorResponse(428, 'PRECONDITION_REQUIRED', 'A valid If-Match offer version is required')

    const body = await readBoundedBody(request)
    if (body instanceof Response) return body
    if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid rights submission')
    const input = body as Record<string, unknown>
    const allowed = new Set(['rightsBasis', 'evidenceRefs', 'effectiveAt', 'expiresAt'])
    if (Object.keys(input).some(key => !allowed.has(key)) ||
        !Object.hasOwn(input, 'rightsBasis') || !Object.hasOwn(input, 'evidenceRefs') || !Object.hasOwn(input, 'effectiveAt') ||
        !['OWNERSHIP', 'EXCLUSIVE_RIGHTS', 'NON_EXCLUSIVE_RIGHTS', 'AGENCY_AUTHORITY', 'CONTRACTUAL_AUTHORITY'].includes(String(input.rightsBasis)) ||
        !Array.isArray(input.evidenceRefs) || input.evidenceRefs.length < 1 || input.evidenceRefs.length > 50 ||
        !input.evidenceRefs.every(ref => typeof ref === 'string' && ref.trim().length > 0 && ref.length <= 512) ||
        typeof input.effectiveAt !== 'string' || !Number.isFinite(Date.parse(input.effectiveAt)) ||
        (input.expiresAt !== undefined && input.expiresAt !== null && (typeof input.expiresAt !== 'string' || !Number.isFinite(Date.parse(input.expiresAt)) ||
          Date.parse(input.expiresAt) <= Date.parse(input.effectiveAt)))) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Rights basis, evidence and effective window are invalid')
    }

    const creatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (creatorId instanceof Response) return creatorId
    const offerResponse = await callW07Subscription({
      request, pathname: `/internal/article-offers/${encodeURIComponent(offerId)}`,
      method: 'GET', principal, verifiedCreatorId: creatorId,
    })
    if (!offerResponse.ok) return offerResponse
    const offerEnvelope: unknown = await offerResponse.json().catch((): null => null)
    const offerData = offerEnvelope && typeof offerEnvelope === 'object' && !Array.isArray(offerEnvelope)
      ? (offerEnvelope as { data?: Record<string, unknown> }).data : undefined
    const offer = offerData?.offer && typeof offerData.offer === 'object' && !Array.isArray(offerData.offer)
      ? offerData.offer as Record<string, unknown> : undefined
    if (!offerData || offerData.offerId !== offerId || offerData.creatorId !== creatorId) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    }
    if (!Number.isSafeInteger(offerData.version) || offerData.version !== Number(match[1])) {
      return errorResponse(412, 'PRECONDITION_FAILED', 'Article offer version changed')
    }
    if (!['DRAFT', 'RIGHTS_PENDING'].includes(String(offerData.status)) ||
        typeof offerData.contentId !== 'string' || !offer ||
        typeof offer.contentVersion !== 'string' || !/^[1-9][0-9]*$/.test(offer.contentVersion) ||
        !Array.isArray(offer.territoryCodes) ||
        !offer.territoryCodes.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(code)))) {
      return errorResponse(409, 'ARTICLE_OFFER_NOT_READY_FOR_RIGHTS', 'Article offer is not eligible for rights submission')
    }

    const denied = await authorizeRightsSubmit(request, principal.userId, principal.layer)
    if (denied) return denied
    const rightsResponse = await callW06Moderation({
      request, pathname: '/internal/rights-commercial-licenses/submit', method: 'POST', principal,
      body: {
        workRef: offerData.contentId,
        contentVersion: Number(offer.contentVersion),
        licensorRef: creatorId,
        rightsBasis: W06_RIGHTS_BASIS[String(input.rightsBasis)],
        territoryCodes: offer.territoryCodes,
        effectiveAt: input.effectiveAt,
        expiresAt: input.expiresAt ?? null,
        evidenceRefs: input.evidenceRefs,
      },
      permissionContext: {
        decision: 'ALLOW', permission: 'rights_commercial_license.submit',
        resourceType: 'RightsCommercialLicenseRequest', policyVersion: 'casl-l0-l8-v1',
        subjectId: principal.userId, layer: principal.layer, reviewerScope: 'own',
      },
    })
    if (!rightsResponse.ok) return rightsResponse
    const rightsEnvelope: unknown = await rightsResponse.clone().json().catch((): null => null)
    const rightsData = rightsEnvelope && typeof rightsEnvelope === 'object' && !Array.isArray(rightsEnvelope)
      ? (rightsEnvelope as { data?: Record<string, unknown> }).data : undefined
    if (!rightsData || typeof rightsData.requestId !== 'string' || !/^rlrq_[A-Za-z0-9_-]{12,100}$/.test(rightsData.requestId)) {
      return errorResponse(503, 'RIGHTS_RESPONSE_INVALID', 'W06 rights request could not be verified')
    }

    const lifecycleResponse = await callW07Subscription({
      request, pathname: `/internal/article-offers/${encodeURIComponent(offerId)}/rights-submitted`,
      method: 'POST', principal, verifiedCreatorId: creatorId,
      body: { rightsRequestId: rightsData.requestId, expectedVersion: Number(match[1]) },
    })
    if (!lifecycleResponse.ok) return lifecycleResponse
    return lifecycleResponse
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator authorization service unavailable')
    if (error instanceof W06ModerationClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article rights submission unavailable')
  }
}

export const dynamic = 'force-dynamic'
