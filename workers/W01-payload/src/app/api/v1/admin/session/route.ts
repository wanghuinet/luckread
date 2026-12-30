import { getBetterAuthPrincipal, W02AuthClientError } from '@/auth/w02-session-client'

const responseHeaders = {
  'cache-control': 'private, no-store',
  vary: 'Cookie',
}

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: responseHeaders,
})

const errorResponse = (status: number, code: string, message: string) => json({
  error: { code, message, details: {} },
  requestId: `req_${crypto.randomUUID()}`,
}, status)

/**
 * Minimal W01 public gate for the Payload Admin login redirect. It exposes no
 * identity/profile data and never grants access itself; Payload's own admin
 * access function revalidates W02 again on every protected operation.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await getBetterAuthPrincipal(request)
    if (
      principal.active !== true ||
      principal.accountState !== 'ACTIVE'
    ) {
      return errorResponse(401, 'UNAUTHENTICATED', 'Authentication required')
    }
    if (principal.layer !== 'L7' && principal.layer !== 'L8') {
      return errorResponse(403, 'PERMISSION_DENIED', 'Payload administrator access required')
    }

    return json({ data: { canAccessAdmin: true } })
  } catch (error) {
    if (error instanceof W02AuthClientError && (error.status === 401 || error.status === 403)) {
      return errorResponse(error.status, error.status === 401 ? 'UNAUTHENTICATED' : 'PERMISSION_DENIED', error.status === 401 ? 'Authentication required' : 'Payload administrator access required')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Administrator session check unavailable')
  }
}
