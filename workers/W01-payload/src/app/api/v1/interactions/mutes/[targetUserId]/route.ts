import {
  callW05Social,
  resolveSocialProfileIdentityId,
  resolveCookieSocialPrincipal,
  W05SocialClientError,
} from '../../../../../../social/w05-social-client.js'
import { TrafficLimitError, enforceW01WriteRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status: code === 'VALIDATION_FAILED' && status === 400 ? 422 : status, headers: { 'cache-control': 'no-store' } },
  )

export async function DELETE(
  request: Request,
  context: { params: Promise<{ targetUserId: string }> },
): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('socialMuteDelete')
    const { targetUserId } = await context.params
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key is required')
    if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')
    const socialTargetUserId = await resolveSocialProfileIdentityId(targetUserId)
    return await callW05Social({
      request,
      pathname: '/internal/social/interactions/mutes/' + encodeURIComponent(socialTargetUserId),
      method: 'DELETE',
      principal,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
