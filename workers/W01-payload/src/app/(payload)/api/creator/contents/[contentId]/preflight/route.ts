import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '@/content/content-write-guard'
import { readBoundedJsonBody } from '@/lib/bounded-request-body'

import {
  callW03Content,
  resolveCookieContentPrincipal,
  W03ContentClientError,
} from '../../../../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

export async function POST(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const { contentId } = await context.params
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(contentId)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid content id')
    }

    const principal = await resolveContentWritePrincipal(request, 'creator-content-preflight', resolveCookieContentPrincipal)
    if (principal instanceof Response) return principal

    const parsed = await readBoundedJsonBody(request, 16 * 1024)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid content preflight request')
    const body: unknown = parsed.value

    return await callW03Content({
      request,
      pathname: '/internal/content/contents/' + encodeURIComponent(contentId) + '/preflight',
      method: 'POST',
      body,
      principal,
    })
  } catch (error) {
    const limited = contentWriteRateLimitResponse(error, request)
    if (limited) return limited
    if (error instanceof W03ContentClientError) {
      return errorResponse(error.status, error.code, 'Content service unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}
