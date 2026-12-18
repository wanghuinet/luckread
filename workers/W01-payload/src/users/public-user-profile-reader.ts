import { getCloudflareContext } from '@opennextjs/cloudflare'
import { enforcePublicReadRateLimit } from '../auth/traffic-limit.js'
import { callW02 } from '../auth/w02-session-client.js'
import { cachedPublicGet } from '../lib/public-response-cache.js'

type W02PublicProfile = {
  id: string
  username: string
  displayName: string | null
  bio: string | null
  avatar: string | null
}

type W04Service = { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }
type AuthoritativeAccountState = { userId: string; accountState: string; accountStateVersion: number }

const accountStateMemo = new Map<string, { eligible: boolean; expiresAt: number }>()
const ACCOUNT_STATE_MEMO_TTL_MS = 2_000
const MAX_ACCOUNT_STATE_MEMO = 512

async function verifyPublicProfileEligibility(request: Request, userId: string): Promise<boolean> {
  const cached = accountStateMemo.get(userId)
  if (cached && cached.expiresAt > Date.now()) return cached.eligible
  if (cached) accountStateMemo.delete(userId)

  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'req_' + crypto.randomUUID()
  let w04: W04Service | undefined
  try {
    const context = await getCloudflareContext({ async: true })
    w04 = (context.env as unknown as { W04_FEED?: W04Service }).W04_FEED
  } catch {
    // The authoritative W02 lookup below remains the fail-closed fallback.
  }

  if (w04) {
    try {
      const projectionResponse = await w04.fetch(new Request(
        'https://luckread-w04.internal/internal/account-state/projection/' + encodeURIComponent(userId),
        { headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Correlation-Id': correlationId,
        } },
      ))
      const payload = await projectionResponse.json() as { data?: Record<string, unknown> }
      if (
        projectionResponse.ok &&
        payload.data?.fresh === true &&
        payload.data.userId === userId &&
        typeof payload.data.accountState === 'string' &&
        typeof payload.data.sourceVersion === 'number' &&
        Number.isSafeInteger(payload.data.sourceVersion)
      ) {
        const eligible = payload.data.accountState === 'ACTIVE'
        rememberAccountState(userId, eligible)
        return eligible
      }
    } catch {
      // Missing, stale or unavailable projections must be checked against W02.
    }
  }

  const response = await callW02('/internal/identity/account-state/' + encodeURIComponent(userId), {
    request,
    method: 'GET',
    timeoutMs: 5_000,
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Correlation-Id': correlationId,
    },
  })
  let payload: unknown = null
  try { payload = await response.json() } catch {}
  if (response.status === 404) {
    rememberAccountState(userId, false)
    return false
  }
  if (!response.ok) throw new Error('W02_ACCOUNT_STATE_UNAVAILABLE')
  const data = payload && typeof payload === 'object'
    ? (payload as { data?: unknown }).data
    : null
  if (!data || typeof data !== 'object') throw new Error('W02_ACCOUNT_STATE_INVALID')
  const state = data as Record<string, unknown>
  if (
    state.userId !== userId ||
    typeof state.accountState !== 'string' ||
    typeof state.accountStateVersion !== 'number' ||
    !Number.isSafeInteger(state.accountStateVersion) ||
    state.accountStateVersion < 1
  ) throw new Error('W02_ACCOUNT_STATE_INVALID')

  const eligible = state.accountState === 'ACTIVE'
  rememberAccountState(userId, eligible)
  if (eligible && w04) {
    try {
      await w04.fetch(new Request('https://luckread-w04.internal/internal/account-state/projection/refresh', {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Correlation-Id': correlationId,
        },
        body: JSON.stringify({
          userId,
          accountState: state.accountState,
          accountStateVersion: state.accountStateVersion,
        }),
      }))
    } catch {
      // Queue refresh is best-effort; the W02 read remains authoritative.
    }
  }
  return eligible
}

function rememberAccountState(userId: string, eligible: boolean): void {
  if (accountStateMemo.size >= MAX_ACCOUNT_STATE_MEMO && !accountStateMemo.has(userId)) {
    const oldest = accountStateMemo.keys().next().value
    if (oldest) accountStateMemo.delete(oldest)
  }
  accountStateMemo.set(userId, { eligible, expiresAt: Date.now() + ACCOUNT_STATE_MEMO_TTL_MS })
}

const notFoundResponse = () => Response.json(
  { error: { code: 'NOT_FOUND', message: 'User not found', details: {} }, requestId: `req_${crypto.randomUUID()}` },
  { status: 404, headers: { 'cache-control': 'no-store' } },
)

async function findPublicUser(request: Request, userId: string): Promise<W02PublicProfile | null> {
  const response = await callW02('/internal/identity/profiles/' + encodeURIComponent(userId), {
    request,
    method: 'GET',
    timeoutMs: 5_000,
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
    },
  })
  let envelope: unknown = null
  try { envelope = await response.json() } catch {}
  if (response.status === 404) return null
  if (!response.ok) throw new Error('W02_PUBLIC_PROFILE_UNAVAILABLE')
  const data = envelope && typeof envelope === 'object'
    ? (envelope as { data?: unknown }).data
    : null
  if (!data || typeof data !== 'object') throw new Error('W02_PUBLIC_PROFILE_INVALID')
  const value = data as Record<string, unknown>
  if (value.id !== userId || typeof value.username !== 'string') {
    throw new Error('W02_PUBLIC_PROFILE_INVALID')
  }
  return {
    id: value.id,
    username: value.username,
    displayName: typeof value.displayName === 'string' ? value.displayName : null,
    bio: typeof value.bio === 'string' ? value.bio : null,
    avatar: typeof value.avatar === 'string' ? value.avatar : null,
  }
}

async function findPublicUserByUsername(request: Request, username: string): Promise<W02PublicProfile | null> {
  const path = '/internal/identity/profiles/by-username/' + encodeURIComponent(username)
  const response = await callW02(path, {
    request,
    method: 'GET',
    timeoutMs: 5_000,
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
    },
  })
  let envelope: unknown = null
  try { envelope = await response.json() } catch {}
  if (response.status === 404) return null
  if (!response.ok) throw new Error('W02_PUBLIC_PROFILE_UNAVAILABLE')
  const data = envelope && typeof envelope === 'object'
    ? (envelope as { data?: unknown }).data
    : null
  if (!data || typeof data !== 'object') throw new Error('W02_PUBLIC_PROFILE_INVALID')
  const value = data as Record<string, unknown>
  if (typeof value.id !== 'string' || typeof value.username !== 'string' ||
      value.username.toLowerCase() !== username.toLowerCase()) {
    throw new Error('W02_PUBLIC_PROFILE_INVALID')
  }
  return {
    id: value.id,
    username: value.username,
    displayName: typeof value.displayName === 'string' ? value.displayName : null,
    bio: typeof value.bio === 'string' ? value.bio : null,
    avatar: typeof value.avatar === 'string' ? value.avatar : null,
  }
}

function toPublicUser(user: W02PublicProfile): Response {
  return Response.json({
    id: user.id,
    identityId: user.id,
    username: user.username,
    displayName: user.displayName,
    bio: user.bio,
    avatar: user.avatar,
    requestId: `req_${crypto.randomUUID()}`,
  }, {
    headers: { 'cache-control': 'public, max-age=30, stale-while-revalidate=120' },
  })
}

/** Public profile reads are served from W02's canonical identity projection. */
export async function getPublicUserProfileResponse(
  request: Request,
  userId: string,
): Promise<Response> {
  await enforcePublicReadRateLimit(request)
  if (!userId || userId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(userId)) {
    return Response.json(
      { error: { code: 'VALIDATION_FAILED', message: 'Invalid user id', details: {} }, requestId: `req_${crypto.randomUUID()}` },
      { status: 422, headers: { 'cache-control': 'no-store' } },
    )
  }

  let eligible: boolean
  try {
    eligible = await verifyPublicProfileEligibility(request, userId)
  } catch {
    return Response.json(
      { error: { code: 'SERVICE_UNAVAILABLE', message: 'Account state could not be verified', details: {} }, requestId: `req_${crypto.randomUUID()}` },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }
  if (!eligible) return notFoundResponse()

  return cachedPublicGet(
    request,
    'user-profile',
    async () => {
      const user = await findPublicUser(request, userId)
      return user ? toPublicUser(user) : notFoundResponse()
    },
    30,
  )
}

/** Public username lookup is resolved from W02's canonical Better Auth user table. */
export async function getPublicUserProfileByUsernameResponse(
  request: Request,
  username: string,
): Promise<Response> {
  await enforcePublicReadRateLimit(request)
  if (!/^[A-Za-z0-9]{6,32}$/.test(username)) {
    return Response.json(
      { error: { code: 'VALIDATION_FAILED', message: 'Invalid username', details: {} }, requestId: `req_${crypto.randomUUID()}` },
      { status: 422, headers: { 'cache-control': 'no-store' } },
    )
  }

  const user = await findPublicUserByUsername(request, username)
  if (!user) return notFoundResponse()
  let eligible: boolean
  try {
    eligible = await verifyPublicProfileEligibility(request, user.id)
  } catch {
    return Response.json(
      { error: { code: 'SERVICE_UNAVAILABLE', message: 'Account state could not be verified', details: {} }, requestId: `req_${crypto.randomUUID()}` },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }
  if (!eligible) return notFoundResponse()

  return cachedPublicGet(
    request,
    'user-profile-by-username',
    async () => toPublicUser(user),
    30,
  )
}
