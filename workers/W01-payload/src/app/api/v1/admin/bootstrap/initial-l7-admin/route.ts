import { callW02 } from '../../../../../../auth/w02-session-client.js'
import { TrafficLimitError, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
import { isEmptyRequestBody } from '../../../../../../lib/bounded-request-body.js'

const jsonError = (status: number, code: string, message: string): Response =>
  Response.json(
    { error: { code, message }, requestId: 'req_' + crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } },
  )

export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    await enforceW01WriteEndpointRateLimit('initialL7AdminBootstrap')
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Bootstrap rate limit service unavailable')
  }
  if (!await isEmptyRequestBody(request.clone())) {
    return jsonError(400, 'VALIDATION_FAILED', 'the fixed-target L7 bootstrap does not accept a request body')
  }

  const authorization = request.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S{100,8192}$/i.test(authorization)) {
    return jsonError(401, 'UNAUTHENTICATED', 'GitHub Actions identity token is required')
  }


  // Forward only the signed GitHub OIDC bearer token. No cookies, caller-
  // supplied identity, target user, role, scope or MFA assertion is accepted.
  const trustedRequest = new Request(request.url, {
    method: 'POST',
    headers: { authorization },
  })

  try {
    const response = await callW02('/internal/authz/bootstrap-initial-l7-admin', {
      request: trustedRequest,
      headers: {
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
      },
    })
    const responseBody = await response.arrayBuffer()
    const headers = new Headers()
    const contentType = response.headers.get('content-type')
    if (contentType) headers.set('content-type', contentType)
    headers.set('cache-control', 'no-store')
    return new Response(responseBody, { status: response.status, headers })
  } catch {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'W02 L7 bootstrap verification is unavailable')
  }
}
