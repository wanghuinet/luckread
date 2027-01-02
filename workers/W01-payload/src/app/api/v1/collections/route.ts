import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '@/content/content-write-guard'
import { callW03Content, resolveContentPrincipal, W03ContentClientError } from '../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` }, {
    status,
    headers: { 'cache-control': 'no-store' },
  })

const requireIdempotency = (request: Request): Response | null => {
  const value = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!value) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key required')
  if (value.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')
  return null
}

export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await resolveContentPrincipal(request)
    if (principal instanceof Response) return principal
    const url = new URL(request.url)
    const cursor = url.searchParams.get('cursor')
    if (cursor && cursor.length > 2048) {
      return errorResponse(400, 'INVALID_CURSOR', 'Invalid cursor')
    }
    const limit = url.searchParams.get('limit')
    if (limit && !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit.trim())) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid limit')
    }
    return await callW03Content({
      request,
      pathname: '/internal/content/collections' + (url.search ? url.search : ''),
      method: 'GET',
      principal,
    })
  } catch (error) {
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await resolveContentWritePrincipal(request, 'collectionCreate')
    if (principal instanceof Response) return principal
    const mutationError = requireIdempotency(request)
    if (mutationError) return mutationError
    return await callW03Content({
      request,
      pathname: '/internal/content/collections',
      method: 'POST',
      body: await (async () => {
        const parsed = await readBoundedJsonBody(request, 16384)
        if (parsed.ok === false) throw new W03ContentClientError(parsed.status, parsed.code, 'Invalid collections request')
        return parsed.value
      })(),
      principal,
    })
  } catch (error) {
    const rateLimited = contentWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof SyntaxError) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid collections request')
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Content service unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}
