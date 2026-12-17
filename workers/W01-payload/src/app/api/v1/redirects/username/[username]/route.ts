import { getPayload } from 'payload'

import config from '@payload-config'
import { enforcePublicReadRateLimit, TrafficLimitError, rateLimitResponse } from '@/auth/traffic-limit'
import { callW02 } from '@/auth/w02-session-client'
import {
  normalizeUsernameRedirectHandle,
  isUsernameRedirectActive,
  usernameRedirectFromPath,
  usernameRedirectTargetPath,
} from '@/lib/username-redirect'

type UsernameRedirectDocument = {
  type?: unknown
  redirectScope?: unknown
  identityId?: unknown
  destinationUsername?: unknown
  expiresAt?: unknown
  to?: { type?: unknown; url?: unknown } | null
}

type RedirectCollectionAPI = {
  find: (args: {
    collection: 'redirects'
    where: Record<string, unknown>
    depth: 0
    limit: 1
    overrideAccess: true
  }) => Promise<{ docs: UsernameRedirectDocument[] }>
}

const redirectAPI = (payload: unknown): RedirectCollectionAPI =>
  payload as RedirectCollectionAPI

const notFound = () => Response.json(
  { error: { code: 'NOT_FOUND', message: 'Username redirect not found', details: {} }, requestId: `req_${crypto.randomUUID()}` },
  { status: 404, headers: { 'cache-control': 'no-store' } },
)

const w02Headers = {
  'X-LuckRead-Caller': 'W01',
  'X-LuckRead-Transport-Version': '1.0',
}

async function resolveLegacyRedirect(request: Request, username: string): Promise<string | null> {
  const now = new Date()
  const payload = await getPayload({ config })
  const result = await redirectAPI(payload).find({
    collection: 'redirects',
    where: { and: [
      { from: { equals: usernameRedirectFromPath(username) } },
      { redirectScope: { equals: 'username' } },
      { expiresAt: { greater_than: now.toISOString() } },
    ] },
    depth: 0, limit: 1, overrideAccess: true,
  })
  const redirect = result.docs[0]
  const identityId = typeof redirect?.identityId === 'string' ? redirect.identityId.trim() : ''
  const destinationUsername = normalizeUsernameRedirectHandle(redirect?.destinationUsername)
  const destinationPath = destinationUsername ? usernameRedirectTargetPath(destinationUsername) : null
  if (!redirect || redirect.type !== '301' || redirect.redirectScope !== 'username' || !identityId ||
      !isUsernameRedirectActive(redirect.expiresAt, now) || redirect.to?.type !== 'custom' ||
      !destinationPath || redirect.to.url !== destinationPath) return null

  // Legacy redirect documents may remain in Payload during staged migration,
  // but identity ownership is always checked against Better Auth / W02.
  const ownerResponse = await callW02('/internal/identity/profiles/' + encodeURIComponent(identityId), {
    request,
    method: 'GET',
    timeoutMs: 5_000,
    headers: w02Headers,
  })
  if (ownerResponse.status === 404) return null
  if (!ownerResponse.ok) throw new Error('W02_LEGACY_REDIRECT_OWNER_UNAVAILABLE')
  const envelope: unknown = await ownerResponse.json().catch((): null => null)
  const owner = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as { data?: unknown }).data
    : null
  if (!owner || typeof owner !== 'object' || Array.isArray(owner) ||
      (owner as { id?: unknown }).id !== identityId ||
      normalizeUsernameRedirectHandle((owner as { username?: unknown }).username)?.toLowerCase() !== destinationUsername?.toLowerCase()) {
    return null
  }
  return destinationUsername
}

export async function GET(
  request: Request,
  context: { params: Promise<{ username: string }> },
): Promise<Response> {
  try {
    await enforcePublicReadRateLimit(request)
    const { username: rawUsername } = await context.params
    const username = normalizeUsernameRedirectHandle(rawUsername)
    if (!username) return notFound()

    const response = await callW02('/internal/identity/username-redirects/' + encodeURIComponent(username), {
      request,
      method: 'GET',
      timeoutMs: 5_000,
      headers: w02Headers,
    })
    if (response.ok) {
      const envelope: unknown = await response.json().catch((): null => null)
      const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
        ? (envelope as { data?: unknown }).data
        : null
      const targetUsername = data && typeof data === 'object' && !Array.isArray(data)
        ? normalizeUsernameRedirectHandle((data as { targetUsername?: unknown }).targetUsername)
        : null
      return targetUsername
        ? Response.json({ targetUsername }, { headers: { 'cache-control': 'no-store' } })
        : notFound()
    }
    if (response.status !== 404) throw new Error('W02_USERNAME_REDIRECT_LOOKUP_UNAVAILABLE')

    const legacyTarget = await resolveLegacyRedirect(request, username)
    return legacyTarget
      ? Response.json({ targetUsername: legacyTarget }, { headers: { 'cache-control': 'no-store' } })
      : notFound()
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return Response.json(
      { error: { code: 'SERVICE_UNAVAILABLE', message: 'Username redirect service unavailable', details: {} }, requestId: 'req_' + crypto.randomUUID() },
      { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '1' } },
    )
  }
}
