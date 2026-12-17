import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '@/auth/traffic-limit'
import { callW02, W02AuthClientError } from '@/auth/w02-session-client'
import { invalidatePublicUserProfile } from '@/lib/public-response-cache'

const requestId = () => `req_${crypto.randomUUID()}`
const errorResponse = (status: number, code: string, message: string) => Response.json(
  { error: { code, message, details: {} }, requestId: requestId() },
  { status, headers: { 'cache-control': 'no-store' } },
)

const w02Headers = {
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
}

async function forwardProfileResponse(response: Response): Promise<Response> {
  let payload: unknown = null
  try { payload = await response.json() } catch {}
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  const etag = response.headers.get('ETag')
  if (etag) headers.set('ETag', etag)
  const envelope = payload && typeof payload === 'object'
    ? payload as Record<string, unknown>
    : null
  if (!response.ok) {
    return new Response(JSON.stringify({
      ...(envelope ?? { error: { code: 'SERVICE_UNAVAILABLE', message: 'Profile service unavailable' } }),
      requestId: requestId(),
    }), { status: response.status, headers })
  }
  const data = envelope?.data
  if (!data || typeof data !== 'object') {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Invalid profile service response')
  }
  const profile = data as Record<string, unknown>
  if (typeof profile.id !== 'string' || typeof profile.username !== 'string') {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Invalid profile service response')
  }
  return new Response(JSON.stringify({
    id: profile.id,
    identityId: profile.id,
    email: typeof profile.email === 'string' ? profile.email : '',
    username: profile.username,
    displayName: typeof profile.displayName === 'string' ? profile.displayName : null,
    bio: typeof profile.bio === 'string' ? profile.bio : null,
    avatar: typeof profile.avatar === 'string' ? profile.avatar : null,
    locale: typeof profile.locale === 'string' ? profile.locale : null,
    timezone: typeof profile.timezone === 'string' ? profile.timezone : null,
    requestId: requestId(),
  }), { status: response.status, headers })
}

function authErrorResponse(error: unknown): Response {
  if (error instanceof W02AuthClientError && error.status === 401) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Authentication required')
  }
  return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Profile service unavailable')
}

export async function GET(request: Request): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const response = await callW02('/internal/identity/profile/me', {
      request,
      method: 'GET',
      headers: w02Headers,
      timeoutMs: 5_000,
    })
    return await forwardProfileResponse(response)
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return authErrorResponse(error)
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Profile service unavailable')
  }

  let body: unknown
  try { body = await request.json() } catch {
    return errorResponse(422, 'VALIDATION_FAILED', 'Invalid request body')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(422, 'VALIDATION_FAILED', 'Invalid request body')
  }

  const input = body as Record<string, unknown>
  if ('username' in input) return errorResponse(409, 'USERNAME_CHANGE_ENDPOINT_REQUIRED', 'Use the dedicated username change endpoint')

  const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
  if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match is required')

  try {
    const response = await callW02('/internal/identity/profile/me', {
      request,
      method: 'PATCH',
      body,
      headers: { ...w02Headers, 'If-Match': ifMatch },
      timeoutMs: 8_000,
    })
    const forwarded = await forwardProfileResponse(response)
    if (response.ok) {
      // The canonical identity ID is the public profile cache key. Username is
      // immutable within this operation and is handled by the dedicated W02 route.
      const profileId = forwarded.headers.get('x-luckread-profile-id')
      if (profileId) await invalidatePublicUserProfile(request, profileId)
      else {
        const responseCopy = forwarded.clone()
        try {
          const value = await responseCopy.json() as { identityId?: unknown }
          if (typeof value.identityId === 'string') await invalidatePublicUserProfile(request, value.identityId)
        } catch {}
      }
    }
    return forwarded
  } catch (error) {
    return authErrorResponse(error)
  }
}
