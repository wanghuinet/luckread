import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
import { isEmptyRequestBody } from '../../../../../../lib/bounded-request-body.js'
import {
  createBuyerJurisdictionVerificationSession,
  W07SubscriptionClientError,
  resolveCookieSubscriptionPrincipal,
} from '../../../../../../subscription/w07-subscription-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })

/** Authenticated buyer endpoint. Buyer identity is derived only from the W02 session. */
export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSubscriptionPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('createBuyerJurisdictionVerificationSession')
    if (!await isEmptyRequestBody(request.clone())) return errorResponse(400, 'VALIDATION_FAILED', 'Verification session request must be empty')
    return await createBuyerJurisdictionVerificationSession({ request, principal })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Verification service unavailable')
  }
}
