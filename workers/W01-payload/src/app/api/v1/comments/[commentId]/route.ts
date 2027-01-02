import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveSocialWritePrincipal, socialWriteRateLimitResponse } from '@/social/social-write-guard'
import {
  callW05Social,
  resolveSocialMentionTargets,
  W05SocialClientError,
} from '../../../../../social/w05-social-client.js'
import { invalidatePublicContentComments } from '../../../../../lib/public-response-cache.js'

const finalizeCommentMutationResponse = async (response: Response): Promise<Response> => {
  const contentId = response.headers.get('X-LuckRead-Content-Id')?.trim() ?? ''
  if (response.ok && contentId) {
    await invalidatePublicContentComments(contentId)
  }
  if (!contentId) return response

  const headers = new Headers(response.headers)
  headers.delete('X-LuckRead-Content-Id')
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status: code === 'VALIDATION_FAILED' && status === 400 ? 422 : status, headers: { 'cache-control': 'no-store' } },
  )

export async function PATCH(
  request: Request,
  context: { params: Promise<{ commentId: string }> },
): Promise<Response> {
  try {
    const { commentId } = await context.params
    if (!commentId?.trim()) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid comment id')

    const principal = await resolveSocialWritePrincipal(request, 'commentUpdate')
    if (principal instanceof Response) return principal

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key required')
    if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')

    const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
    if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match required')
    if (ifMatch === '*') return errorResponse(412, 'PRECONDITION_FAILED', 'If-Match precondition failed')
    if (ifMatch.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid If-Match header')

    const parsed = await readBoundedJsonBody(request, 65536)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid JSON body')
    const body: unknown = parsed.value

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid request body')
    }

    const bodyValue = (body as { body?: unknown }).body
    if (typeof bodyValue !== 'string') {
      return errorResponse(422, 'VALIDATION_FAILED', 'Comment body is required')
    }

    const mentions = await resolveSocialMentionTargets(bodyValue)
    return await finalizeCommentMutationResponse(await callW05Social({
      request,
      pathname: '/internal/social/comments/' + encodeURIComponent(commentId),
      method: 'PATCH',
      principal,
      body: { body: bodyValue, mentions },
    }))
  } catch (error) {
    const rateLimited = socialWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W05SocialClientError) {
      return errorResponse(error.status, error.code, error.message)
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ commentId: string }> },
): Promise<Response> {
  try {
    const { commentId } = await context.params
    if (!commentId?.trim()) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid comment id')

    const principal = await resolveSocialWritePrincipal(request, 'commentDelete')
    if (principal instanceof Response) return principal

    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key required')
    if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')

    return await finalizeCommentMutationResponse(await callW05Social({
      request,
      pathname: '/internal/social/comments/' + encodeURIComponent(commentId),
      method: 'DELETE',
      principal,
    }))
  } catch (error) {
    const rateLimited = socialWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W05SocialClientError) {
      return errorResponse(error.status, error.code, error.message)
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
