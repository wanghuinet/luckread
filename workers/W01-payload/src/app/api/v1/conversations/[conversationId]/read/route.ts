import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveMessagingWritePrincipal, messagingWriteRateLimitResponse } from '@/social/messaging-write-guard'
import {
  callW05Social,
  W05SocialClientError,
  resolveCookieSocialPrincipal,
} from '../../../../../../social/w05-social-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, { status, headers: { 'cache-control': 'no-store' } })

export async function POST(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
): Promise<Response> {
  try {
    const principal = await resolveMessagingWritePrincipal(request, 'conversationRead')
    if (principal instanceof Response) return principal
    const { conversationId } = await context.params
    if (!conversationId?.trim()) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid conversation id')
    const parsed = await readBoundedJsonBody(request, 4096)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid read payload')
    const body: unknown = parsed.value
    return await callW05Social({
      request,
      pathname: '/internal/messaging/conversations/' + encodeURIComponent(conversationId) + '/read',
      method: 'POST',
      principal,
      body,
    })
  } catch (error) {
    const rateLimited = messagingWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Messaging service unavailable')
  }
}
