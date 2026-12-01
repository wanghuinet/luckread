import { callW08Creator } from '../../../../../auth/w08-creator-client.js'
import {
  callW07Subscription,
  resolveCookieSubscriptionPrincipal,
  W07SubscriptionClientError,
} from '../../../../../subscription/w07-subscription-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    if (!request.headers.get('Idempotency-Key')?.trim()) {
      return errorResponse(428, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
    }
    let body: unknown
    try { body = await request.json() as unknown } catch {
      return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON body is required')
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(400, 'VALIDATION_FAILED', 'A valid merchant profile is required')
    }
    const creatorResponse = await callW08Creator(request, '/internal/creator/self', 'GET')
    if (!creatorResponse.ok) return errorResponse(503, 'CREATOR_IDENTITY_UNAVAILABLE', 'Creator identity unavailable')
    const creatorEnvelope: unknown = await creatorResponse.json().catch(() => null)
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
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, 'Merchant onboarding unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Merchant onboarding unavailable')
  }
}
