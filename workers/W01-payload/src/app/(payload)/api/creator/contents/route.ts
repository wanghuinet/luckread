import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '@/content/content-write-guard'
import {
  callW03Content,
  resolveCookieContentPrincipal,
  resolveVerifiedContentCreatorId,
  W03ContentClientError,
} from '../../../../../content/w03-content-client.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await resolveContentWritePrincipal(request, 'creatorContentCreate', resolveCookieContentPrincipal)
    if (principal instanceof Response) return principal

    const parsed = await readBoundedJsonBody(request, 65536)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid content request')
    const body: unknown = parsed.value

    let verifiedCreatorId: string | undefined
    if (body && typeof body === 'object' && !Array.isArray(body) &&
        (body as { accessMode?: unknown }).accessMode === 'MEMBERS_ONLY') {
      const resolved = await resolveVerifiedContentCreatorId(request, principal)
      if (resolved instanceof Response) return resolved
      verifiedCreatorId = resolved
    }

    return await callW03Content({
      request,
      pathname: '/internal/content/contents',
      method: 'POST',
      body,
      principal,
      verifiedCreatorId,
    })
  } catch (error) {
    const rateLimited = contentWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W03ContentClientError) {
      return errorResponse(error.status, error.code, 'Content service unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}
export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal

    const url = new URL(request.url)
    return await callW03Content({
      request,
      pathname: `/internal/content/creator-contents${url.search}`,
      method: 'GET',
      principal,
    })
  } catch (error) {
    if (error instanceof W03ContentClientError) {
      return errorResponse(error.status, error.code, 'Content service unavailable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Content service unavailable')
  }
}
