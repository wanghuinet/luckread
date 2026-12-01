import { createSumsubBuyerVerificationSession, SumsubAccessTokenError } from './sumsub-access-token.js'

type Env = Readonly<{
  SUMSUB_APP_TOKEN?: string
  SUMSUB_SECRET_KEY?: string
  SUMSUB_VERIFICATION_LEVEL?: string
  SUMSUB_ENVIRONMENT?: string
}>

function jsonError(status: number, code: string): Response {
  return Response.json({ error: { code, message: code === 'SERVICE_UNAVAILABLE' ? 'Verification service unavailable' : 'Verification session unavailable', details: {} }, requestId: 'req_' + crypto.randomUUID() }, {
    status, headers: { 'cache-control': 'no-store' },
  })
}

/** Internal W01-only endpoint; never accepts a buyer identifier from request data. */
export async function handleSumsubBuyerVerificationSessionRequest(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response | null> {
  let pathname: string
  try { pathname = new URL(request.url).pathname } catch { return jsonError(400, 'VALIDATION_FAILED') }
  if (pathname !== '/internal/buyer-jurisdiction/verification-session') return null
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
  if (request.headers.get('X-LuckRead-Caller') !== 'W01' ||
      request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
      !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
      request.headers.has('Authorization') || request.headers.has('Cookie')) {
    return jsonError(403, 'PERMISSION_DENIED')
  }
  const buyerUserId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
  try {
    const result = await createSumsubBuyerVerificationSession(buyerUserId, env, fetchImpl)
    return Response.json({ data: result, requestId: 'req_' + crypto.randomUUID() }, {
      headers: { 'cache-control': 'no-store', 'pragma': 'no-cache' },
    })
  } catch (error) {
    if (error instanceof SumsubAccessTokenError) {
      return jsonError(error.code === 'INVALID_PRINCIPAL' ? 403 : error.code === 'CONFIGURATION_MISSING' ? 503 : 502,
        error.code === 'INVALID_PRINCIPAL' ? 'PERMISSION_DENIED' : 'SERVICE_UNAVAILABLE')
    }
    return jsonError(503, 'SERVICE_UNAVAILABLE')
  }
}
