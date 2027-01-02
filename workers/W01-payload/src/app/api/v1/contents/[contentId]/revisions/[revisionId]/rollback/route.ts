import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '@/content/content-write-guard'
import {
  callW03Content,
  resolveCookieContentPrincipal,
  resolveVerifiedContentCreatorId,
  W03ContentClientError,
} from '@/content/w03-content-client.js'
import {
  invalidatePublicContentComments,
  invalidatePublicContentDetail,
  invalidatePublicContentList,
  invalidatePublicContentVisibility,
} from '@/lib/public-response-cache.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

const requireMutationHeaders = (request: Request): Response | null => {
  const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
  if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key required')
  if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')
  if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match required')
  if (ifMatch === '*') return errorResponse(412, 'PRECONDITION_FAILED', 'If-Match precondition failed')
  if (ifMatch.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid If-Match header')
  return null
}

export async function POST(
  request: Request,
  context: { params: Promise<{ contentId: string; revisionId: string }> },
): Promise<Response> {
  try {
    const principal = await resolveContentWritePrincipal(request, 'contentRevisionRollback', resolveCookieContentPrincipal)
    if (principal instanceof Response) return principal
    const { contentId, revisionId } = await context.params
    const mutationError = requireMutationHeaders(request)
    if (mutationError) return mutationError
    const verifiedCreatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (verifiedCreatorId instanceof Response) return verifiedCreatorId
    const response = await callW03Content({
      request,
      pathname: '/internal/content/contents/' + encodeURIComponent(contentId) + '/revisions/' + encodeURIComponent(revisionId) + '/rollback',
      method: 'POST',
      body: await (async () => {
        const parsed = await readBoundedJsonBody(request, 65536)
        if (parsed.ok === false) throw new W03ContentClientError(parsed.status, parsed.code, 'Invalid revision rollback request')
        return parsed.value
      })(),
      principal,
      verifiedCreatorId,
    })
    if (response.ok) {
      await invalidatePublicContentComments(contentId)
      await invalidatePublicContentVisibility(contentId)
      await invalidatePublicContentDetail(request, contentId)
      await invalidatePublicContentList(request)
    }
    return response
  } catch (error) {
    const rateLimited = contentWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof SyntaxError) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid revision rollback request')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content revision service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content revision service unavailable')
  }
}
