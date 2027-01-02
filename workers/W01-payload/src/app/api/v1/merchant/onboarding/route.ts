import { callW08Creator } from '../../../../../auth/w08-creator-client.js'
import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../auth/traffic-limit.js'
import {
  callW07Subscription,
  resolveCookieSubscriptionPrincipal,
  W07SubscriptionClientError,
} from '../../../../../subscription/w07-subscription-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })

type BodyReadResult = { ok: true; value: unknown } | { ok: false; response: Response }

async function readBoundedBody(request: Request): Promise<BodyReadResult> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Merchant onboarding body is too large') }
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
        return { ok: false, response: errorResponse(400, 'VALIDATION_FAILED', 'Merchant onboarding body is too large') }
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

export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('merchantOnboarding')
    if (!request.headers.get('Idempotency-Key')?.trim()) {
      return errorResponse(428, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
    }
    const bodyResult = await readBoundedBody(request)
    if (bodyResult.ok === false) return bodyResult.response
    const body = bodyResult.value
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(400, 'VALIDATION_FAILED', 'A valid merchant profile is required')
    }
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
      pathname: '/merchant/onboarding',
      method: 'POST',
      principal,
      verifiedCreatorId: creatorId,
      body,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, 'Merchant onboarding unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Merchant onboarding unavailable')
  }
}
