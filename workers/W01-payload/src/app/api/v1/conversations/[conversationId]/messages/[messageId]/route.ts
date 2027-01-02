import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveMessagingWritePrincipal, messagingWriteRateLimitResponse } from '@/social/messaging-write-guard'
import {
  callW05Social,
  resolveCookieSocialPrincipal,
  W05SocialClientError,
} from '../../../../../../../social/w05-social-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, {
    status,
    headers: { 'cache-control': 'no-store' },
  })

type RouteContext = { params: Promise<{ conversationId: string; messageId: string }> }

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const principal = await resolveMessagingWritePrincipal(request, 'conversationMessageMutation')
    if (principal instanceof Response) return principal
    const { conversationId, messageId } = await context.params
    if (!conversationId?.trim() || !messageId?.trim()) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid message reference')
    const parsed = await readBoundedJsonBody(request, 65536)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid edit payload')
    const body: unknown = parsed.value
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== 'body') ||
      typeof (body as { body?: unknown }).body !== 'string') {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid edit payload')
    }
    return await callW05Social({
      request,
      pathname: '/internal/messaging/conversations/' + encodeURIComponent(conversationId) +
        '/messages/' + encodeURIComponent(messageId),
      method: 'PATCH',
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

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const principal = await resolveMessagingWritePrincipal(request, 'conversationMessageMutation')
    if (principal instanceof Response) return principal
    const { conversationId, messageId } = await context.params
    if (!conversationId?.trim() || !messageId?.trim()) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid message reference')
    return await callW05Social({
      request,
      pathname: '/internal/messaging/conversations/' + encodeURIComponent(conversationId) +
        '/messages/' + encodeURIComponent(messageId),
      method: 'DELETE',
      principal,
    })
  } catch (error) {
    const rateLimited = messagingWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Messaging service unavailable')
  }
}
