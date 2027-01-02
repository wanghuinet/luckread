import { TrafficLimitError, enforceW01WriteRateLimit, enforceW01WriteAccountRateLimit, rateLimitResponse } from '../../../../auth/traffic-limit.js'
import { readBoundedJsonBody } from '../../../../lib/bounded-request-body.js'
import {
  callW05Social,
  W05SocialClientError,
  resolveCookieSocialPrincipal,
  resolveSocialProfileIdentityId,
} from '../../../../social/w05-social-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, { status, headers: { 'cache-control': 'no-store' } })

export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal
    const url = new URL(request.url)
    return await callW05Social({ request, pathname: '/internal/messaging/requests' + (url.search || ''), method: 'GET', principal })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Message requests unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    const parsed = await readBoundedJsonBody(request, 16 * 1024)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, parsed.code === 'PAYLOAD_TOO_LARGE' ? 'Request body exceeds 16 KiB' : 'Invalid request body')
    const body: unknown = parsed.value
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      typeof (body as { recipientUserId?: unknown }).recipientUserId !== 'string' ||
      typeof (body as { body?: unknown }).body !== 'string') {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid message request')
    }
    const recipientUserId = await resolveSocialProfileIdentityId((body as { recipientUserId: string }).recipientUserId)
    return await callW05Social({
      request, pathname: '/internal/messaging/requests', method: 'POST', principal,
      body: { recipientUserId, body: (body as { body: string }).body },
    })
  } catch (error) {
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Message requests unavailable')
  }
}
