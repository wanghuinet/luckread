import { TrafficLimitError, enforcePublicReadRateLimit, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit, enforceW01WriteRateLimit, rateLimitResponse } from '@/auth/traffic-limit'
import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { callW02, getBetterAuthPrincipal, W02AuthClientError } from '@/auth/w02-session-client'
import { callW03Content } from '@/content/w03-content-client'
import { invalidatePublicUserProfile, invalidatePublicUserProfileByUsername } from '@/lib/public-response-cache'

type JsonRecord = Record<string, unknown>

type UsernameState = {
  data?: {
    username?: unknown
    previousUsername?: unknown
    usernameVersion?: unknown
    canChangeAt?: unknown
  }
}

const requestId = () => `req_${crypto.randomUUID()}`

const errorResponse = (status: number, code: string, message: string) => Response.json(
  { error: { code, message, details: {} }, requestId: requestId() },
  { status, headers: { 'cache-control': 'no-store' } },
)

const authErrorResponse = (error: unknown): Response => {
  if (error instanceof W02AuthClientError && error.status === 401) {
    return errorResponse(401, 'UNAUTHENTICATED', 'Authentication required')
  }
  return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username service unavailable')
}

async function readJson(response: Response): Promise<unknown> {
  try { return await response.json() } catch { return null }
}

function forwardW02Response(response: Response, payload: unknown): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  const etag = response.headers.get('ETag')
  if (etag) headers.set('ETag', etag)
  return new Response(JSON.stringify(
    payload && typeof payload === 'object'
      ? { ...(payload as JsonRecord), requestId: requestId() }
      : { error: { code: 'SERVICE_UNAVAILABLE', message: 'Invalid username service response' }, requestId: requestId() },
  ), { status: response.status, headers })
}

const w02Headers = {
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
}

export async function GET(request: Request): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const response = await callW02('/internal/auth/username/state', {
      request,
      method: 'GET',
      headers: w02Headers,
    })
    return forwardW02Response(response, await readJson(response))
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
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username service unavailable')
  }

  let principal
  try {
    principal = await getBetterAuthPrincipal(request)
  } catch (error) {
    return authErrorResponse(error)
  }

  try {
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('changeUsername')
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username service unavailable')
  }

  const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
  if (!idempotencyKey) return errorResponse(428, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
  if (!ifMatch) return errorResponse(428, 'PRECONDITION_REQUIRED', 'If-Match is required')

  const parsed = await readBoundedJsonBody(request, 4 * 1024)
  if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid username request')
  const input: unknown = parsed.value
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return errorResponse(422, 'VALIDATION_FAILED', 'Invalid username request')
  }
  const record = input as JsonRecord
  if (Object.keys(record).length !== 1 || typeof record.username !== 'string') {
    return errorResponse(422, 'VALIDATION_FAILED', 'Only the username field is accepted')
  }

  // First ask W02 to replay an existing idempotency receipt or validate that a
  // new rename is otherwise admissible. W02 requests W03 eligibility only for
  // a genuinely new mutation, so retries never depend on W03 availability.
  let response: Response
  let payload: unknown
  try {
    response = await callW02('/internal/auth/username/change', {
      request,
      method: 'POST',
      body: { username: record.username },
      headers: {
        ...w02Headers,
        'Idempotency-Key': idempotencyKey,
        'If-Match': ifMatch,
      },
    })
    payload = await readJson(response)
  } catch (error) {
    return authErrorResponse(error)
  }

  const firstErrorCode = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as { error?: { code?: unknown } }).error?.code
    : undefined
  if (response.status === 428 && firstErrorCode === 'REDIRECT_ELIGIBILITY_REQUIRED') {
    let redirectEligible: boolean
    try {
      const eligibilityResponse = await callW03Content({
        request,
        pathname: '/internal/content/username-redirect-eligibility/' + encodeURIComponent(principal.userId),
        method: 'GET',
      })
      if (!eligibilityResponse.ok) return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username eligibility service unavailable')
      const envelope: unknown = await eligibilityResponse.json().catch((): null => null)
      const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
        ? (envelope as { data?: unknown }).data
        : null
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          typeof (data as { eligible?: unknown }).eligible !== 'boolean') {
        return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username eligibility response invalid')
      }
      redirectEligible = (data as { eligible: boolean }).eligible
    } catch {
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username eligibility service unavailable')
    }

    try {
      response = await callW02('/internal/auth/username/change', {
        request,
        method: 'POST',
        body: { username: record.username, redirectEligible },
        headers: {
          ...w02Headers,
          'Idempotency-Key': idempotencyKey,
          'If-Match': ifMatch,
        },
      })
      payload = await readJson(response)
    } catch (error) {
      return authErrorResponse(error)
    }
  }
  if (!response.ok) return forwardW02Response(response, payload)

  const state = payload && typeof payload === 'object'
    ? (payload as UsernameState).data
    : null
  const changedUsername = state && typeof state.username === 'string' ? state.username : null
  const previousUsername = state && typeof state.previousUsername === 'string' ? state.previousUsername : null
  if (!changedUsername || !previousUsername) {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Username service returned an invalid result')
  }

  try {
    // W02 is authoritative; W01 performs cache invalidation only. No Payload
    // Users read/write or username-history hook participates in this mutation.
    await invalidatePublicUserProfile(request, principal.userId)
    const usernames = new Set([previousUsername, changedUsername])
    await Promise.all([...usernames].map(username => invalidatePublicUserProfileByUsername(request, username)))
  } catch {
    // The W02 mutation is durable and idempotent. Retrying with the same key
    // replays the committed result and completes cache invalidation safely.
    return errorResponse(503, 'CACHE_INVALIDATION_PENDING', 'Username changed; profile cache invalidation is pending')
  }

  return forwardW02Response(response, payload)
}
