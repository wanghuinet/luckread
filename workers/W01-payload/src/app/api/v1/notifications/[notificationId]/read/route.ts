import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
import { isEmptyRequestBody } from '../../../../../../lib/bounded-request-body.js'
import {
  callW05Social,
  W05SocialClientError,
  resolveCookieSocialPrincipal,
} from '../../../../../../social/w05-social-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, { status })

export async function POST(
  request: Request,
  context: { params: Promise<{ notificationId: string }> },
): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('markNotificationRead')
    if (!await isEmptyRequestBody(request.clone())) return errorResponse(400, 'VALIDATION_FAILED', 'Notification read request must be empty')
    const { notificationId } = await context.params
    if (!notificationId?.trim()) return errorResponse(400, 'VALIDATION_FAILED', 'Invalid notification id')
    return await callW05Social({
      request,
      pathname: '/internal/social/notifications/' + encodeURIComponent(notificationId) + '/read',
      method: 'POST',
      principal,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
