import { callW08Creator, creatorServiceUnavailable } from '../../../../auth/w08-creator-client.js'
import { resolveCookieContentPrincipal } from '../../../../content/w03-content-client.js'
import { resolveContentWritePrincipal, contentWriteRateLimitResponse } from '../../../../content/content-write-guard.js'
import { enforcePublicReadRateLimit, TrafficLimitError, rateLimitResponse } from '../../../../auth/traffic-limit.js'
import { readBoundedJsonBody } from '../../../../lib/bounded-request-body.js'
const bodyError = (status: number, code: string, message: string) => Response.json(
  { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() },
  { status, headers: { 'cache-control': 'no-store' } },
)

export async function GET(request: Request): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const url = new URL(request.url)
    const path = '/api/v1/creator-applications/me' + (url.search || '')
    return await callW08Creator(request, path, 'GET')
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return creatorServiceUnavailable(error)
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const principal = await resolveContentWritePrincipal(request, 'creatorApplicationCreate', resolveCookieContentPrincipal)
    if (principal instanceof Response) return principal
    const parsed = await readBoundedJsonBody(request.clone(), 8 * 1024)
    if (parsed.ok === false) return bodyError(parsed.status, parsed.code, 'Invalid creator application request')
    return await callW08Creator(request, '/api/v1/creator-applications', 'POST')
  } catch (error) {
    const limited = contentWriteRateLimitResponse(error, request)
    if (limited) return limited
    return creatorServiceUnavailable(error)
  }
}
