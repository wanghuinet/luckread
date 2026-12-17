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

  return cachedPublicGet(
    request,
    'user-profile-by-username',
    async () => {
      const user = await findPublicUserByUsername(request, username)
      return user ? toPublicUser(user) : notFoundResponse()
    },
    30,
  )
}
