import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '@/content/content-write-guard'
import { callW03Content, resolveContentPrincipal, W03ContentClientError } from '../../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` }, {
    status,
    headers: { 'cache-control': 'no-store' },
  })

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

export async function GET(
  request: Request,
  context: { params: Promise<{ collectionId: string }> },
): Promise<Response> {
  try {
    const { collectionId } = await context.params
    const principal = await resolveContentPrincipal(request)
    if (principal instanceof Response) return principal
    return await callW03Content({
      request,
      pathname: '/internal/content/collections/' + encodeURIComponent(collectionId),
      method: 'GET',
      principal,
    })
  } catch (error) {
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ collectionId: string }> },
): Promise<Response> {
  try {
    const { collectionId } = await context.params
    const principal = await resolveContentWritePrincipal(request, 'collectionUpdate')
    if (principal instanceof Response) return principal
    const mutationError = requireMutationHeaders(request)
    if (mutationError) return mutationError
    return await callW03Content({
      request,
      pathname: '/internal/content/collections/' + encodeURIComponent(collectionId),
      method: 'PATCH',
      body: await (async () => {
        const parsed = await readBoundedJsonBody(request, 16384)
        if (parsed.ok === false) throw new W03ContentClientError(parsed.status, parsed.code, 'Invalid collection request')
        return parsed.value
      })(),
      principal,
    })
  } catch (error) {
    const rateLimited = contentWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof SyntaxError) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid collection request')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ collectionId: string }> },
): Promise<Response> {
  try {
    const { collectionId } = await context.params
    const principal = await resolveContentWritePrincipal(request, 'collectionDelete')
    if (principal instanceof Response) return principal
    const mutationError = requireMutationHeaders(request)
    if (mutationError) return mutationError
    return await callW03Content({
      request,
      pathname: '/internal/content/collections/' + encodeURIComponent(collectionId),
      method: 'DELETE',
      principal,
    })
  } catch (error) {
    const rateLimited = contentWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}
