import { getCloudflareContext } from '@opennextjs/cloudflare'
import { getPayload } from 'payload'

import config from '@payload-config'
import { callW02 } from '../auth/w02-session-client.js'
import {
  resolveContentPrincipal,
  resolveCookieContentPrincipal,
  type ContentPrincipal,
} from '../content/w03-content-client.js'
import { extractSocialTokens } from './social-token-parser.js'
import { relayW05Response } from './w05-response.js'
import { createW05SocialCaller, createW05SocialPublicCaller } from './w05-social-transport.js'

type W05SocialService = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export class W05SocialClientError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

async function getW05Service(): Promise<W05SocialService> {
  const context = await getCloudflareContext({ async: true })
  const service = (context.env as unknown as { W05_SOCIAL?: W05SocialService }).W05_SOCIAL
  if (!service) throw new W05SocialClientError(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  return service
}

export async function resolveSocialPrincipal(request: Request): Promise<ContentPrincipal | Response> {
  return resolveContentPrincipal(request)
}

export async function resolveCookieSocialPrincipal(request: Request): Promise<ContentPrincipal | Response> {
  return resolveCookieContentPrincipal(request)
}

export async function resolveOptionalCookieSocialPrincipal(
  request: Request,
): Promise<ContentPrincipal | Response | null> {
  if (!request.headers.get('Authorization') && !request.headers.get('cookie')) return null

  const principal = await resolveCookieSocialPrincipal(request)
  if (principal instanceof Response && principal.status === 401) return null
  return principal
}


export type ResolvedSocialMention = { userId: string; handle: string }

export async function resolveSocialMentionTargets(body: string): Promise<ResolvedSocialMention[]> {
  const unique = Array.from(new Set(
    extractSocialTokens(body)
      .filter((token) => token.kind === 'mention')
      .map((token) => token.normalized),
  )).slice(0, 20)
  if (!unique.length) return []

  const response = await callW02('/internal/identity/mentions/resolve', {
    request: new Request('https://luckread-w02.internal/internal/identity/mentions/resolve', {
      method: 'POST',
      headers: {
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
      },
    }),
    method: 'POST',
    body: { handles: unique },
    timeoutMs: 5_000,
    headers: {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
    },
  })

  let payload: unknown = null
  try { payload = await response.json() } catch {}
  const data = payload && typeof payload === 'object'
    ? (payload as { data?: unknown }).data
    : null
  if (!response.ok || !Array.isArray(data)) {
    throw new W05SocialClientError(
      response.status || 503,
      'IDENTITY_LOOKUP_UNAVAILABLE',
      'Identity lookup unavailable',
    )
  }
  return data.flatMap((item): ResolvedSocialMention[] => {
    if (!item || typeof item !== 'object') return []
    const value = item as { userId?: unknown; handle?: unknown }
    if (typeof value.userId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.userId) ||
        typeof value.handle !== 'string' || !/^[A-Za-z0-9]{6,32}$/.test(value.handle)) return []
    return [{ userId: value.userId, handle: value.handle }]
  })
}

const isPayloadNotFound = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const details = error as { status?: unknown; statusCode?: unknown; code?: unknown }
  return details.status === 404 || details.statusCode === 404 || details.code === 'NOT_FOUND'
}

const canonicalIdentityId = (user: unknown): string | null => {
  if (!user || typeof user !== 'object') return null
  const value = (user as { identityId?: unknown }).identityId
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(normalized) ? normalized : null
}

/**
 * Accept either a legacy Payload profile-row ID or a canonical W02 identity ID,
 * but only ever return the identity ID used by W05's social relation tables.
 */
export async function resolveSocialProfileIdentity(
  profileIdValue: string,
): Promise<{ identityId: string; payloadProfileId: string }> {
  const normalized = typeof profileIdValue === 'string' ? profileIdValue.trim() : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(normalized)) {
    throw new W05SocialClientError(400, 'VALIDATION_FAILED', 'Invalid target user id')
  }

  // Canonical opaque IDs are verified by W02. Only numeric legacy Payload
  // row IDs use the temporary compatibility lookup below.
  if (!/^[0-9]+$/.test(normalized)) {
    const response = await callW02('/internal/identity/profiles/' + encodeURIComponent(normalized), {
      request: new Request('https://luckread-w02.internal/internal/identity/profiles/' + encodeURIComponent(normalized), {
        method: 'GET',
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
        },
      }),
      method: 'GET',
      timeoutMs: 5_000,
      headers: {
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
      },
    })
    if (response.status === 404) throw new W05SocialClientError(404, 'NOT_FOUND', 'Target user not found')
    if (!response.ok) throw new W05SocialClientError(503, 'SERVICE_UNAVAILABLE', 'Profile identity lookup unavailable')
    return { identityId: normalized, payloadProfileId: normalized }
  }

  // Numeric Payload IDs remain accepted only for historical links/data until
  // the legacy projection and all inbound references are reconciled.
  const payload = await getPayload({ config })
  let user: unknown = null
  try {
    user = await payload.findByID({
      collection: 'users',
      id: normalized,
      depth: 0,
      overrideAccess: true,
    })
  } catch (error) {
    if (!isPayloadNotFound(error)) throw error
  }
  if (!user) {
    const byIdentity = await payload.find({
      collection: 'users',
      where: { identityId: { equals: normalized } },
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { id: true, identityId: true } as any,
    })
    user = byIdentity.docs[0] ?? null
  }
  if (!user) throw new W05SocialClientError(404, 'NOT_FOUND', 'Target user not found')
  const record = user as { id?: unknown; identityId?: unknown }
  const identityId = canonicalIdentityId(user)
  if (!identityId) throw new W05SocialClientError(503, 'SERVICE_UNAVAILABLE', 'Profile identity mapping unavailable')
  const rawPayloadId = typeof record.id === 'number' || typeof record.id === 'string'
    ? String(record.id).trim()
    : ''
  const payloadProfileId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(rawPayloadId) ? rawPayloadId : normalized
  return { identityId, payloadProfileId }
}

export async function resolveSocialProfileIdentityId(profileIdValue: string): Promise<string> {
  return (await resolveSocialProfileIdentity(profileIdValue)).identityId
}

/** Backwards-compatible existence assertion for callers that only need validation. */
export async function assertSocialTargetUserExists(targetUserId: string): Promise<void> {
  await resolveSocialProfileIdentityId(targetUserId)
}

export async function callW05SocialPublic(input: {
  request: Request
  pathname: string
  method: string
  principal?: ContentPrincipal | null
  body?: unknown
}): Promise<Response> {
  return createW05SocialPublicCaller(getW05Service)(input)
}

export const callW05Social = createW05SocialCaller(getW05Service)
