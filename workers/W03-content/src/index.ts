/// <reference types="@cloudflare/workers-types" />

import {
  ContentRuntimeError,
  MEMBERS_ONLY_CONTENT_PREVIEW_TITLE,
  createContent,
  createRequestId,
  deleteContent,
  getContent,
  resolvePublishedMediaReferenceAccess,
  listContents,
  searchPublishedContents,
  listFollowingOwnerContents,
  listPublishedContentsByIds,
  type PublishedContentsByIdsReadStore,
  type FollowingOwnerContentsReadStore,
  type ContentDetailReadStore,
  type CreatorContentsReadStore,
  type ContentRevisionReadStore,
  type ContentCreateStore,
  type ContentMutationStore,
  listCreatorContents,
  validateListFilters,
  toErrorResponse,
  transitionContentState,
  applyModerationContentTransition,
  listContentRevisions,
  getContentRevision,
  rollbackContentRevision,
  listDueScheduledContentCandidates,
  publishAuthorizedScheduledContents,
  updateContent,
  type ContentState,
  type PublicContentListReadStore,
} from './content-runtime.js'
import { normalizePreflightInput, preflightContent } from './publish-preflight.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'
import type {
  PublishedMediaReferenceReadStore,
  W03PublishedMediaReferenceRuntimeEnv,
} from './published-media-reference-read-store.js'
import type { ContentContextReadStore } from './content-context-read-store-postgres.js'
import { createContentTranslationService, type ContentTranslationServiceDependencies, type TranslationSourceContent } from './content-translation-service.js'
import type { WorkersAI } from './cloudflare-m2m100-provider.js'
import {
  createContentRelationship,
  listContentRelationships,
  revokeContentRelationship,
  appendPostThreadNext,
  listPostThread,
  type ContentRelationshipDirection,
  type ContentRelationshipMutationStore,
  type PostThreadReadStore,
} from './content-relationships.js'
import {
  createSeries,
  deleteSeries,
  getSeries,
  listCreatorSeries,
  updateSeries,
  type SeriesReadStore,
  type SeriesCreateStore,
  type SeriesUpdateStore,
  type SeriesDeleteStore,
} from './content-series.js'
import {
  createCollection,
  deleteCollection,
  getCollection,
  listCreatorCollections,
  updateCollection,
  type CollectionListReadStore,
  type CollectionCreateStore,
  type CollectionUpdateStore,
  type CollectionDeleteStore,
} from './content-collections.js'
import {
  attachSeriesMember,
  listSeriesMembers,
  removeSeriesMember,
  reorderSeriesMember,
  type SeriesMembersReadStore,
  type SeriesMemberAttachStore,
  type SeriesMemberRemoveStore,
  type SeriesMemberReorderStore,
} from './content-series-members.js'
import {
  attachCollectionMember,
  listCollectionMembers,
  removeCollectionMember,
  reorderCollectionMember,
  type CollectionMembersReadStore,
  type CollectionMemberAttachStore,
  type CollectionMemberRemoveStore,
  type CollectionMemberReorderStore,
} from './content-collection-members.js'

type RateLimitBinding = { limit(input: { key: string }): Promise<{ success: boolean }> }

interface Env extends W03PublishedMediaReferenceRuntimeEnv {
  AI?: WorkersAI
  HYPERDRIVE_CONTENT_PG?: { connectionString?: string }
  W07_SUBSCRIPTION?: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }
  CONTENT_PUBLIC_READ_LIMITER?: RateLimitBinding
  CONTENT_MUTATION_LIMITER?: RateLimitBinding
  CONTENT_ORIGIN_GLOBAL_LIMITER?: RateLimitBinding
}

const verifyIpAuthorityForContent = async (
  request: Request,
  env: Env,
  creatorId: string,
  ipId: string,
  contentType: 'article' | 'post' | 'video',
): Promise<string> => {
  const service = env.W07_SUBSCRIPTION
  if (!service) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim()
  if (!correlationId) throw new ContentRuntimeError('UNAUTHENTICATED', 401)
  let response: Response
  try {
    response = await service.fetch(new Request('https://luckread-w07.internal/internal/pay007/ip-authority/verify', {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'X-LuckRead-Caller': 'W03',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Correlation-Id': correlationId,
        'X-LuckRead-Principal-User-Id': creatorId,
        'X-LuckRead-Principal-Layer': 'L7',
        'X-LuckRead-Verified-Creator-Id': creatorId,
      },
      body: JSON.stringify({
        ipId,
        territory: 'WORLDWIDE',
        channel: 'WEB',
        workType: contentType.toUpperCase(),
        at: new Date().toISOString(),
        purpose: 'OWNERSHIP_ASSOCIATION',
      }),
    }))
  } catch {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (!response.ok) {
    if (response.status === 400) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
    if (response.status === 403) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
    if (response.status === 404) throw new ContentRuntimeError('NOT_FOUND', 404)
    if (response.status === 409 || response.status === 412) throw new ContentRuntimeError('CONFLICT', 409)
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const envelope: unknown = await response.json().catch(() => null)
  const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
    ? (envelope as Record<string, unknown>).data as Record<string, unknown> | undefined
    : undefined
  const snapshot = data?.snapshot as { ip?: { ipId?: unknown; state?: unknown; version?: unknown; owners?: unknown[] }; disputeOpen?: unknown } | undefined
  const validOwner = snapshot?.ip?.owners?.some((owner) =>
    !!owner && typeof owner === 'object' &&
    (owner as Record<string, unknown>).beneficiaryId === creatorId &&
    (owner as Record<string, unknown>).state === 'ACTIVE',
  )
  if (data?.verified !== true || data.creatorId !== creatorId ||
      snapshot?.ip?.ipId !== ipId || snapshot.ip.state !== 'ACTIVE' ||
      !Number.isSafeInteger(snapshot.ip.version) || !validOwner ||
      snapshot.disputeOpen !== false) {
    throw new ContentRuntimeError('CONFLICT', 409)
  }
  return JSON.stringify(snapshot)
}

const getRateKey = (request: Request): string => {
  const supplied = request.headers.get('X-LuckRead-Rate-Key')?.trim()
  if (supplied) return supplied
  const principal = request.headers.get('X-LuckRead-Principal-User-Id')?.trim()
  if (principal) return 'user:' + principal
  const clientIp = request.headers.get('X-LuckRead-Client-IP')?.trim()
  return clientIp ? 'ip:' + clientIp : 'transport:W01'
}

const enforceRateLimits = async (request: Request, env: Env | undefined, operation: string): Promise<void> => {
  // Worker runtime always supplies Env in production; tests and direct runtime callers may omit it.
  const actorLimiter = operation === 'read' ? env?.CONTENT_PUBLIC_READ_LIMITER : env?.CONTENT_MUTATION_LIMITER
  const globalLimiter = env?.CONTENT_ORIGIN_GLOBAL_LIMITER
  if (globalLimiter) {
    const globalResult = await globalLimiter.limit({ key: 'origin:' + operation })
    if (!globalResult.success) throw new ContentRuntimeError('RATE_LIMITED', 429)
  }
  if (actorLimiter) {
    const actorResult = await actorLimiter.limit({ key: operation + ':' + getRateKey(request) })
    if (!actorResult.success) throw new ContentRuntimeError('RATE_LIMITED', 429)
  }
}

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

const requireTransport = (request: Request): void => {
  if (
    request.headers.get('X-LuckRead-Caller') !== 'W01' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
    !(request.headers.get('X-LuckRead-Correlation-Id')?.trim())
  ) {
    throw new ContentRuntimeError('PERMISSION_DENIED', 403)
  }
}

const requireBackgroundTransport = (request: Request): void => {
  requireTransport(request)
  if (
    request.headers.has('Authorization') ||
    request.headers.has('Cookie') ||
    request.headers.has('X-LuckRead-Principal-User-Id') ||
    request.headers.has('X-LuckRead-Principal-Layer') ||
    request.headers.has('X-LuckRead-Principal-Verified') ||
    request.headers.has('X-LuckRead-Verified-Creator-Id') ||
    request.headers.get('X-LuckRead-Rate-Key') !== 'scheduled-publish'
  ) {
    throw new ContentRuntimeError('PERMISSION_DENIED', 403)
  }
}

const requiredPrincipal = (request: Request): { userId: string; layer: string } => {
  const userId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  if (!userId || !layer) throw new ContentRuntimeError('UNAUTHENTICATED', 401)
  return { userId, layer }
}

export const hasCreatorContentPermission = (layer: string): boolean =>
  /^L[3-4]$/.test(layer)

export const hasSocialPostPermission = (layer: string): boolean =>
  /^L[2-8]$/.test(layer)

const requiredSocialPostPrincipal = (request: Request): { userId: string; layer: string } => {
  const principal = requiredPrincipal(request)
  if (!hasSocialPostPermission(principal.layer)) {
    throw new ContentRuntimeError('PERMISSION_DENIED', 403)
  }
  return principal
}

const requiredCreatorPrincipal = (request: Request): { userId: string; layer: string } => {
  const principal = requiredPrincipal(request)
  if (!hasCreatorContentPermission(principal.layer)) {
    throw new ContentRuntimeError('PERMISSION_DENIED', 403)
  }
  return principal
}

const requireVerifiedCreatorId = (request: Request): string => {
  const creatorId = request.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() ?? ''
  if (!creatorId || creatorId.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(creatorId)) {
    throw new ContentRuntimeError('PERMISSION_DENIED', 403)
  }
  return creatorId
}

const requireIfMatch = (request: Request): string => {
  const value = request.headers.get('If-Match')?.trim() ?? ''
  if (!value) throw new ContentRuntimeError('PRECONDITION_REQUIRED', 428)
  if (value.length > 256) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  if (value === '*') throw new ContentRuntimeError('PRECONDITION_FAILED', 412)
  return value
}

const requireIdempotency = (request: Request): string => {
  const value = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!value) throw new ContentRuntimeError('PRECONDITION_REQUIRED', 428)
  if (value.length > 256) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  return value
}

export const parseListLimit = (value: string | null): number => {
  if (value === null || value.trim() === '') return 20
  if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(value.trim())) {
    throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  }
  return Number(value)
}

const parseRevisionListLimit = (value: string | null): number => {
  if (value === null || value.trim() === '') return 20
  if (!/^(?:[1-9]|[1-9][0-9]|100)$/.test(value.trim())) {
    throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  }
  return Number(value)
}

const parseBody = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('INVALID')
    }
    return body as Record<string, unknown>
  } catch {
    throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  }
}

const decodePathSegment = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new ContentRuntimeError('VALIDATION_FAILED', 400)
  }
}

const resolveCreatorMembershipAccess = async (
  request: Request,
  env: Env,
  subscriberId: string,
  creatorId: string,
): Promise<boolean> => {
  const service = env.W07_SUBSCRIPTION
  if (!service) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  if (!correlationId || !layer) throw new ContentRuntimeError('UNAUTHENTICATED', 401)
  let response: Response
  try {
    response = await service.fetch(new Request('https://luckread-w07.internal/internal/entitlements/decision', {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'X-LuckRead-Caller': 'W03',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Correlation-Id': correlationId,
        'X-LuckRead-Principal-User-Id': subscriberId,
        'X-LuckRead-Principal-Layer': layer,
      },
      body: JSON.stringify({
        entitlementKey: 'creator.membership',
        resourceScopeType: 'CREATOR',
        resourceScopeId: creatorId,
      }),
      signal: AbortSignal.timeout(3_000),
    }))
  } catch {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (!response.ok) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  let payload: unknown
  try { payload = await response.json() } catch {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const data = (payload as { data?: unknown }).data
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      typeof (data as { allowed?: unknown }).allowed !== 'boolean' ||
      !['GRANT_ACTIVE', 'GRANT_REQUIRED', 'RECONCILIATION_REQUIRED'].includes(String((data as { reason?: unknown }).reason))) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const decision = data as { allowed: boolean; reason: string }
  if ((decision.allowed && decision.reason !== 'GRANT_ACTIVE') ||
      (!decision.allowed && decision.reason === 'GRANT_ACTIVE')) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  return decision.allowed
}


const resolveSingleContentPurchaseAccess = async (
  request: Request,
  env: Env,
  subscriberId: string,
  creatorId: string,
  contentId: string,
): Promise<boolean> => {
  const service = env.W07_SUBSCRIPTION
  if (!service) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  const buyerMarketCode = request.headers.get('X-LuckRead-Resolved-Buyer-Market')?.trim() ?? ''
  if (!correlationId || !layer) throw new ContentRuntimeError('UNAUTHENTICATED', 401)
  if (!isCatalogMarketCode(buyerMarketCode)) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  let response: Response
  try {
    response = await service.fetch(new Request('https://luckread-w07.internal/internal/entitlements/decision', {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'X-LuckRead-Caller': 'W03',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Correlation-Id': correlationId,
        'X-LuckRead-Principal-User-Id': subscriberId,
        'X-LuckRead-Principal-Layer': layer,
        'X-LuckRead-Resolved-Buyer-Market': buyerMarketCode,
      },
      body: JSON.stringify({
        entitlementKey: 'content.purchase',
        resourceScopeType: 'CONTENT',
        resourceScopeId: contentId,
        resourceOwnerId: creatorId,
      }),
      signal: AbortSignal.timeout(3_000),
    }))
  } catch {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (!response.ok) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  let payload: unknown
  try { payload = await response.json() } catch {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const data = (payload as { data?: unknown }).data
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      typeof (data as { allowed?: unknown }).allowed !== 'boolean' ||
      !['GRANT_ACTIVE', 'GRANT_REQUIRED', 'RECONCILIATION_REQUIRED'].includes(String((data as { reason?: unknown }).reason))) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const decision = data as { allowed: boolean; reason: string }
  if ((decision.allowed && decision.reason !== 'GRANT_ACTIVE') ||
      (!decision.allowed && decision.reason === 'GRANT_ACTIVE')) {
    throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  return decision.allowed
}

const getPath = (pathname: string): {id?: string; state?: boolean; preflight?: boolean; revisions?: boolean; relationships?: boolean; relationshipId?: string; revisionId?: string; rollback?: boolean; thread?: boolean; series?: boolean; seriesMembers?: boolean; seriesMemberContentId?: string; collections?: boolean; collectionMembers?: boolean; collectionMemberContentId?: string} | null => {
  const parts = pathname.split('/').filter(Boolean)
  if (parts.length === 3 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents') {
    return {}
  }
  if (parts.length === 4 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents') {
    return { id: decodePathSegment(parts[3]) }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'state') {
    return { id: decodePathSegment(parts[3]), state: true }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'preflight') {
    return { id: decodePathSegment(parts[3]), preflight: true }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'revisions') {
    return { id: decodePathSegment(parts[3]), revisions: true }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'relationships') {
    return { id: decodePathSegment(parts[3]), relationships: true }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'thread') {
    return { id: decodePathSegment(parts[3]), thread: true }
  }
  if (parts.length === 6 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'relationships') {
    return { id: decodePathSegment(parts[3]), relationships: true, relationshipId: decodePathSegment(parts[5]) }
  }
  if (parts.length === 4 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'series') {
    return { id: decodePathSegment(parts[3]), series: true }
  }
  if (parts.length === 3 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'series') {
    return { series: true }
  }
  if (parts.length === 4 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'collections') {
    return { id: decodePathSegment(parts[3]), collections: true }
  }
  if (parts.length === 3 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'collections') {
    return { collections: true }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'collections' && parts[4] === 'members') {
    return { id: decodePathSegment(parts[3]), collectionMembers: true }
  }
  if (parts.length === 6 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'collections' && parts[4] === 'members') {
    return { id: decodePathSegment(parts[3]), collectionMembers: true, collectionMemberContentId: decodePathSegment(parts[5]) }
  }
  if (parts.length === 5 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'series' && parts[4] === 'members') {
    return { id: decodePathSegment(parts[3]), seriesMembers: true }
  }
  if (parts.length === 6 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'series' && parts[4] === 'members') {
    return { id: decodePathSegment(parts[3]), seriesMembers: true, seriesMemberContentId: decodePathSegment(parts[5]) }
  }
  if (parts.length === 6 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'revisions') {
    return { id: decodePathSegment(parts[3]), revisions: true, revisionId: decodePathSegment(parts[5]) }
  }
  if (parts.length === 7 && parts[0] === 'internal' && parts[1] === 'content' && parts[2] === 'contents' && parts[4] === 'revisions' && parts[6] === 'rollback') {
    return { id: decodePathSegment(parts[3]), revisions: true, revisionId: decodePathSegment(parts[5]), rollback: true }
  }
  return null
}

export type W03ContentWorkerDependencies = Readonly<{
  /** Optional injected media-reference reader; primarily used by focused tests. */
  publishedMediaReferenceReadStore?: PublishedMediaReferenceReadStore
  /** Runtime-only provider; the Worker entrypoint supplies the Hyperdrive implementation. */
  publishedMediaReferenceReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => PublishedMediaReferenceReadStore
  /** Neon store provider for public canonical content search and list reads. */
  publicContentListReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => PublicContentListReadStore | undefined
  /** Neon store provider for canonical content detail reads. */
  contentDetailReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentDetailReadStore | undefined
  /** Neon store provider for owner-scoped, filterable creator content lists. */
  creatorContentsReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CreatorContentsReadStore | undefined
  /** Neon store provider for owner-scoped content revision history reads. */
  contentRevisionReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentRevisionReadStore | undefined
  /** Neon store provider for the bounded bookmark-content batch read. */
  publishedContentsByIdsReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => PublishedContentsByIdsReadStore | undefined
  /** Neon store provider for the authorized following-feed content projection. */
  followingOwnerContentsReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => FollowingOwnerContentsReadStore | undefined
  /** Neon store provider for the bounded native post-thread read. */
  postThreadReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => PostThreadReadStore | undefined
  /** Neon store provider for the bounded creator-series reads. */
  seriesReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesReadStore | undefined
  /** Neon store provider for the atomic creator-series create mutation. */
  seriesCreateStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesCreateStore | undefined
  /** Neon store provider for the atomic creator-series update mutation. */
  seriesUpdateStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesUpdateStore | undefined
  /** Neon store provider for the atomic creator-series soft-delete mutation. */
  seriesDeleteStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesDeleteStore | undefined
  /** Neon store provider for the bounded creator-collection list read. */
  collectionListReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionListReadStore | undefined
  /** Neon store provider for the atomic collection-create mutation. */
  collectionCreateStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionCreateStore | undefined
  /** Neon store provider for the atomic collection-update mutation. */
  collectionUpdateStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionUpdateStore | undefined
  /** Neon store provider for the atomic collection-delete mutation. */
  collectionDeleteStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionDeleteStore | undefined
  /** Neon store provider for the atomic Collection member attachment mutation. */
  collectionMemberAttachStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionMemberAttachStore | undefined
  /** Neon store provider for the atomic Collection member removal mutation. */
  collectionMemberRemoveStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionMemberRemoveStore | undefined
  /** Neon store provider for the atomic Collection member reorder mutation. */
  collectionMemberReorderStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => CollectionMemberReorderStore | undefined
  /** Neon store provider for the atomic Series member attachment mutation. */
  seriesMemberAttachStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesMemberAttachStore | undefined
  /** Neon store provider for the atomic Series member removal mutation. */
  seriesMemberRemoveStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesMemberRemoveStore | undefined
  /** Neon store provider for the atomic Series member reorder mutation. */
  seriesMemberReorderStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => SeriesMemberReorderStore | undefined
  /** Neon store provider for Neon-backed reference relationship create/revoke mutations. */
  contentRelationshipMutationStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentRelationshipMutationStore | undefined
  /** Neon store provider for bounded series and collection member reads. */
  membersReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => {
    series: SeriesMembersReadStore
    collections: CollectionMembersReadStore
  } | undefined
  /** Neon store provider for Neon-backed canonical content creation. */
  contentCreateStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentCreateStore | undefined
  /** Neon store provider for canonical content update, delete, and owner-authorized state transitions. */
  contentMutationStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentMutationStore | undefined
  /** Neon store provider for W01/W05 canonical content-context projections. */
  contentContextReadStoreProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => ContentContextReadStore | undefined
  /** W03-only runtime dependencies for verified current translation reads. */
  contentTranslationReadRuntimeProvider?: (
    env: W03PublishedMediaReferenceRuntimeEnv,
  ) => Pick<ContentTranslationServiceDependencies, 'storage' | 'metadata' | 'withIdentityLock' | 'providerIdentity' | 'provider' | 'budget'>
}>

const requireStore = <T>(store: T | undefined): T => {
  if (!store) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
  return store
}

export function createW03ContentWorker(dependencies: W03ContentWorkerDependencies = {}) {
  return {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url)
      const isRead = request.method === 'GET' || (request.method === 'POST' && ['/internal/content/following-feed', '/internal/content/search', '/internal/content/published-social-context-batch'].includes(url.pathname))
      await enforceRateLimits(request, env, isRead ? 'read' : 'write')

      if (url.pathname === '/internal/content/published-social-context-batch') {
        if (request.method !== 'POST') {
          return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        }
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W05' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        let body: unknown
        try { body = await request.json() } catch { throw new ContentRuntimeError('VALIDATION_FAILED', 400) }
        if (
          !body || typeof body !== 'object' || Array.isArray(body) ||
          !Array.isArray((body as { contentIds?: unknown }).contentIds) ||
          ((body as { contentIds: unknown[] }).contentIds).length > 50 ||
          !((body as { contentIds: unknown[] }).contentIds).every(value => typeof value === 'string')
        ) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const contentIds = (body as { contentIds: string[] }).contentIds
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        const items = await requireStore(contextReadStore).getPublishedContentSocialContexts(contentIds)
        return json({ data: { items }, requestId: createRequestId() })
      }

      const publishedSocialContextMatch = /^\/internal\/content\/contents\/([^/]+)\/published-social-context$/.exec(url.pathname)
      if (publishedSocialContextMatch) {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W05' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const contentId = decodePathSegment(publishedSocialContextMatch[1] ?? '')
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        const context = await requireStore(contextReadStore).getPublishedContentSocialContext(contentId)
        return json({ data: context, requestId: createRequestId() })
      }

      const publicPostContextMatch = /^\/internal\/content\/contents\/([^/]+)\/public-post-context\/([^/]+)$/.exec(url.pathname)
      if (publicPostContextMatch) {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W05' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const contentId = decodePathSegment(publicPostContextMatch[1] ?? '')
        const ownerUserId = decodePathSegment(publicPostContextMatch[2] ?? '')
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        const context = await requireStore(contextReadStore).getPublishedOwnerPostContext(contentId, ownerUserId)
        return json({ data: context, requestId: createRequestId() })
      }

      const ownedPostContextMatch = /^\/internal\/content\/contents\/([^/]+)\/owned-post-context$/.exec(url.pathname)
      if (ownedPostContextMatch) {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W05' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const principal = requiredPrincipal(request)
        if (!hasSocialPostPermission(principal.layer)) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        const contentId = decodePathSegment(ownedPostContextMatch[1] ?? '')
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        const context = await requireStore(contextReadStore).getOwnedPostContext(contentId, principal.userId)
        return json({ data: context, requestId: createRequestId() })
      }

      if (request.method === 'POST' && url.pathname === '/internal/content/following-feed') {
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W04' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const viewerUserId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(viewerUserId)) {
          throw new ContentRuntimeError('UNAUTHENTICATED', 401)
        }
        const rawBody = await request.text()
        if (rawBody.length > 70000) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        let parsedBody: unknown
        try { parsedBody = JSON.parse(rawBody) } catch {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = parsedBody as Record<string, unknown>
        if (Object.keys(body).some((key) => !['ownerUserIds', 'cursor', 'limit'].includes(key))) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const ownerUserIds = body.ownerUserIds
        if (
          !Array.isArray(ownerUserIds) ||
          ownerUserIds.length < 1 ||
          ownerUserIds.length > 500 ||
          ownerUserIds.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))
        ) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const cursor = body.cursor === null || body.cursor === undefined
          ? null
          : typeof body.cursor === 'string'
            ? body.cursor.trim() || null
            : (() => { throw new ContentRuntimeError('VALIDATION_FAILED', 400) })()
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        if (body.limit !== undefined && typeof body.limit !== 'number' && typeof body.limit !== 'string') {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const page = await listFollowingOwnerContents(requireStore(dependencies.followingOwnerContentsReadStoreProvider?.(env)), viewerUserId, ownerUserIds as string[], cursor, parseListLimit(body.limit === undefined ? null : String(body.limit)))
        return json({
          data: {
            items: page.items.map((item) => ({
              id: item.id,
              slug: item.slug,
              ownerUserId: item.ownerUserId,
              creatorId: item.creatorId ?? item.ownerUserId,
              createdAt: item.createdAt,
              contentType: item.contentType,
              title: item.accessMode === 'MEMBERS_ONLY' ? MEMBERS_ONLY_CONTENT_PREVIEW_TITLE : item.title,
              accessMode: item.accessMode ?? 'PUBLIC',
              // Feed remains metadata-only: a member must open the canonical
              // detail route for the W07 entitlement check before refs are returned.
              updatedAt: item.updatedAt,
            })),
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }


      if (request.method === 'POST' && url.pathname === '/internal/content/search') {
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W04' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)

        const rawBody = await request.text()
        if (rawBody.length > 10000) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        let parsedBody: unknown
        try { parsedBody = JSON.parse(rawBody) } catch {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = parsedBody as Record<string, unknown>
        if (Object.keys(body).some((key) => !['q', 'cursor', 'limit'].includes(key))) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        if (typeof body.q !== 'string') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const query = body.q.normalize('NFKC').trim()
        if (!query || query.length > 256) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const cursor = body.cursor === null || body.cursor === undefined
          ? null
          : typeof body.cursor === 'string'
            ? body.cursor.trim() || null
            : (() => { throw new ContentRuntimeError('VALIDATION_FAILED', 400) })()
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        if (body.limit !== undefined && typeof body.limit !== 'number' && typeof body.limit !== 'string') {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }

        const page = await searchPublishedContents(requireStore(dependencies.publicContentListReadStoreProvider?.(env)), query, cursor, parseListLimit(body.limit === undefined ? null : String(body.limit)))
        return json({
          data: {
            items: page.items.map((item) => ({
              id: item.id,
              slug: item.slug,
              ownerUserId: item.ownerUserId,
              creatorId: item.creatorId ?? item.ownerUserId,
              createdAt: item.createdAt,
              contentType: item.contentType,
              title: item.accessMode === 'MEMBERS_ONLY' ? MEMBERS_ONLY_CONTENT_PREVIEW_TITLE : item.title,
              accessMode: item.accessMode ?? 'PUBLIC',
              // Search is metadata-only: a member must open the canonical
              // detail route for the W07 entitlement check before refs are returned.
              updatedAt: item.updatedAt,
            })),
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }

      const isModerationTransition =
        request.method === 'POST' &&
        /^\/internal\/content\/contents\/[^/]+\/state$/.test(url.pathname) &&
        request.headers.get('X-LuckRead-Caller') === 'W06'

      if (isModerationTransition) {
        if (
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        const principal = requiredPrincipal(request)
        if (!/^L[0-8]$/.test(principal.layer) || Number(principal.layer.slice(1)) < 6) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        const decisionId = request.headers.get('X-LuckRead-Moderation-Decision-Id')?.trim() ?? ''
        const policyVersion = request.headers.get('X-LuckRead-Moderation-Policy-Version')?.trim() ?? ''
        const outcome = request.headers.get('X-LuckRead-Moderation-Outcome')?.trim() ?? ''
        if (!decisionId || !policyVersion || !['APPROVED', 'REJECTED'].includes(outcome)) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        const ifMatch = requireIfMatch(request)
        const idempotencyKey = requireIdempotency(request)
        const body = await parseBody(request)
        if (
          body.decisionId !== decisionId ||
          body.policyVersion !== policyVersion ||
          body.to !== outcome ||
          body.targetContentState !== 'PENDING_REVIEW'
        ) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const parts = url.pathname.split('/').filter(Boolean)
        return json({
          ...await applyModerationContentTransition(mutationStore, {
            contentId: decodeURIComponent(parts[3]),
            decisionId,
            policyVersion,
            outcome: outcome as 'APPROVED' | 'REJECTED',
            ifMatch,
            idempotencyKey,
          }, new Date()),
          requestId: createRequestId(),
        })
      }


      requireTransport(request)

      if (url.pathname === '/internal/content/scheduled-due') {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        requireBackgroundTransport(request)
        let hasUnexpectedQueryParameter = false
        url.searchParams.forEach((_value, key) => {
          if (key !== 'limit') hasUnexpectedQueryParameter = true
        })
        if (hasUnexpectedQueryParameter || url.searchParams.getAll('limit').length > 1) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const limit = parseListLimit(url.searchParams.get('limit') ?? '50')
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const items = await listDueScheduledContentCandidates(
          mutationStore,
          new Date(),
          limit,
        )
        return json({ data: { items }, requestId: createRequestId() })
      }

      if (url.pathname === '/internal/content/scheduled-publish/commit') {
        if (request.method !== 'POST') {
          return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        }
        requireBackgroundTransport(request)
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const body = await parseBody(request)
        if (
          Object.keys(body).some((key) => key !== 'items') ||
          !Array.isArray(body.items) ||
          body.items.length > 50
        ) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const result = await publishAuthorizedScheduledContents(
          mutationStore,
          body.items,
          new Date(),
        )
        return json({ data: result, requestId: createRequestId() })
      }

      if (url.pathname === '/internal/content/public-media-reference') {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        if (
          request.headers.has('Authorization') ||
          request.headers.has('Cookie') ||
          url.search.slice(1).split('&').length !== 1 ||
          !url.search.slice(1).startsWith('url=') ||
          !url.searchParams.has('url')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        const mediaUrl = url.searchParams.get('url') ?? ''
        if (!mediaUrl || mediaUrl.length > 2048) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const viewerUserId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() || null
        const mediaReferenceReadStore =
          dependencies.publishedMediaReferenceReadStore ??
          dependencies.publishedMediaReferenceReadStoreProvider?.(env)
        if (!mediaReferenceReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const access = await resolvePublishedMediaReferenceAccess(
          mediaUrl,
          viewerUserId,
          viewerUserId
            ? (creatorId) => resolveCreatorMembershipAccess(request, env, viewerUserId, creatorId)
            : undefined,
          mediaReferenceReadStore,
          viewerUserId
            ? (creatorId, contentId) => resolveSingleContentPurchaseAccess(request, env, viewerUserId, creatorId, contentId)
            : undefined,
        )
        return json({ data: access, requestId: createRequestId() })
      }

      if (url.pathname === '/internal/content/bookmarked-items') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        requiredPrincipal(request)
        const body = await parseBody(request)
        const ids = body.ids
        if (
          !Array.isArray(ids) ||
          ids.length > 50 ||
          ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))
        ) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const items = await listPublishedContentsByIds(requireStore(dependencies.publishedContentsByIdsReadStoreProvider?.(env)), ids)
        return json({
          data: {
            items: items.map(item => {
              const membersOnly = item.accessMode === 'MEMBERS_ONLY'
              return {
                id: item.id,
                slug: item.slug,
                ownerUserId: item.ownerUserId,
                creatorId: item.creatorId,
                contentType: item.contentType,
                title: item.accessMode === 'MEMBERS_ONLY' ? MEMBERS_ONLY_CONTENT_PREVIEW_TITLE : item.title,
                accessMode: item.accessMode ?? 'PUBLIC',
                // Bookmark projections are not an authorization boundary.
                // Always omit protected references here; detail checks W07.
                bodyRef: membersOnly ? '' : item.bodyRef,
                mediaRefs: membersOnly ? [] : item.mediaRefs,
                coverRef: membersOnly ? null : item.coverRef,
                mediaWarning: membersOnly ? null : item.mediaWarning ?? null,
                createdAt: item.createdAt,
                updatedAt: item.updatedAt,
              }
            }),
          },
          requestId: createRequestId(),
        })
      }
      const publicAuthorContextMatch = /^\/internal\/content\/contents\/([^/]+)\/public-author-context$/.exec(url.pathname)
      if (publicAuthorContextMatch) {
        if (request.method !== 'GET') {
          return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        }
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W01' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') ||
          request.headers.has('Cookie') ||
          request.headers.has('X-LuckRead-Principal-User-Id')
        ) {
          throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        }
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const contentId = decodePathSegment(publicAuthorContextMatch[1] ?? '')
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        const context = await requireStore(contextReadStore).getPublishedContentAuthorContext(contentId)
        return json({ data: context, requestId: createRequestId() })
      }

      const translationGenerateMatch = /^\/internal\/content\/contents\/([^/]+)\/translations$/.exec(url.pathname)
      if (translationGenerateMatch) {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        requireTransport(request)
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const principal = requiredPrincipal(request)
        const idempotencyKey = requireIdempotency(request)
        const body = await parseBody(request)
        if (
          Object.keys(body).some((key) => !['sourceLanguage', 'targetLanguage', 'mode', 'expectedContentVersion'].includes(key)) ||
          typeof body.sourceLanguage !== 'string' || body.sourceLanguage.length > 35 ||
          typeof body.targetLanguage !== 'string' || body.targetLanguage.length > 35 ||
          body.mode !== 'MANUAL' ||
          (body.expectedContentVersion !== undefined && (!Number.isSafeInteger(body.expectedContentVersion) || Number(body.expectedContentVersion) < 1))
        ) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const contentId = decodePathSegment(translationGenerateMatch[1] ?? '')
        const runtime = dependencies.contentTranslationReadRuntimeProvider?.(env)
        if (!runtime) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const service = createContentTranslationService({
          ...runtime,
          loadAuthorizedSource: async (requestedContentId, principalUserId): Promise<TranslationSourceContent | null> => {
            const membershipCheckCache = new Map<string, Promise<boolean>>()
            const resolveMembership = (creatorId: string): Promise<boolean> => {
              let pending = membershipCheckCache.get(creatorId)
              if (!pending) {
                pending = resolveCreatorMembershipAccess(request, env, principalUserId, creatorId)
                membershipCheckCache.set(creatorId, pending)
              }
              return pending
            }
            const detailStore = dependencies.contentDetailReadStoreProvider?.(env)
            if (!detailStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            const content = await getContent(
              detailStore,
              requestedContentId,
              principalUserId,
              resolveMembership,
              (creatorId, currentContentId) =>
                resolveSingleContentPurchaseAccess(request, env, principalUserId, creatorId, currentContentId),
            )
            if (!(content.accessGranted ?? content.accessMode !== 'MEMBERS_ONLY')) {
              throw new ContentRuntimeError('PERMISSION_DENIED', 403)
            }
            if (!content.bodyRef) return null
            const contextStore = dependencies.contentContextReadStoreProvider?.(env)
            if (!contextStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            const references = await contextStore.listPublishedMembersOnlyBodyReferences(content.bodyRef, 51)
            if (references.length > 50) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            for (const reference of references) {
              if (principalUserId === reference.owner_user_id) continue
              if (!reference.creator_id) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
              const member = await resolveMembership(reference.creator_id)
              const purchased = !member
                ? await resolveSingleContentPurchaseAccess(request, env, principalUserId, reference.creator_id, reference.content_id)
                : false
              if (!member && !purchased) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
            }
            return {
              id: content.id,
              revision: content.revision,
              version: content.version,
              title: content.title,
              bodyRef: content.bodyRef,
            }
          },
        })
        let result
        try {
          result = await service.translate({
            contentId,
            principalUserId: principal.userId,
            sourceLanguage: body.sourceLanguage,
            targetLanguage: body.targetLanguage,
            mode: 'MANUAL',
            userInitiated: true,
            idempotencyKey,
            ...(body.expectedContentVersion !== undefined ? { expectedContentVersion: Number(body.expectedContentVersion) } : {}),
          })
        } catch (error) {
          const code = error instanceof Error ? error.message : ''
          if (code === 'W03_TRANSLATION_BUDGET_EXHAUSTED') {
            throw new ContentRuntimeError('TRANSLATION_BUDGET_EXHAUSTED', 429)
          }
          if (code === 'W03_TRANSLATION_CONCURRENCY_LIMIT' || code === 'W03_TRANSLATION_IDENTITY_IN_PROGRESS') {
            throw new ContentRuntimeError('TRANSLATION_CONCURRENCY_LIMIT', 429)
          }
          if (code === 'W03_TRANSLATION_IDEMPOTENCY_KEY_REUSED') {
            throw new ContentRuntimeError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 422)
          }
          if (code === 'W03_TRANSLATION_IDEMPOTENCY_REPLAY') {
            throw new ContentRuntimeError('CONFLICT', 409)
          }
          if (code.startsWith('W03_TRANSLATION_BUDGET_')) {
            throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
          }
          throw error
        }
        return json({
          data: {
            translationId: result.metadata.translationId,
            contentId: result.artifact.contentId,
            contentRevision: result.artifact.contentRevision,
            contentVersion: result.metadata.contentVersion,
            sourceLanguage: result.artifact.sourceLanguage,
            targetLanguage: result.artifact.targetLanguage,
            translatedTitle: result.artifact.title,
            translatedBody: result.artifact.body,
            status: 'READY',
            provider: result.artifact.providerId,
            model: result.artifact.providerModel,
            artifactContentType: result.metadata.artifactContentType,
            artifactSizeBytes: result.metadata.artifactSizeBytes,
            artifactSha256: result.metadata.artifactSha256,
            createdAt: result.metadata.createdAt,
          },
          requestId: createRequestId(),
        }, 201)
      }

      const translationReadMatch = /^\/internal\/content\/contents\/([^/]+)\/translations\/([^/]+)$/.exec(url.pathname)
      if (translationReadMatch) {
        if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        requireTransport(request)
        const sourceLanguages = url.searchParams.getAll('sourceLanguage')
        if (url.searchParams.size !== 1 || sourceLanguages.length !== 1 || !sourceLanguages[0] || sourceLanguages[0].length > 35) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const principal = requiredPrincipal(request)
        const contentId = decodePathSegment(translationReadMatch[1] ?? '')
        const targetLanguage = decodePathSegment(translationReadMatch[2] ?? '')
        const sourceLanguage = sourceLanguages[0]
        const runtime = dependencies.contentTranslationReadRuntimeProvider?.(env)
        if (!runtime) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)

        const service = createContentTranslationService({
          ...runtime,
          loadAuthorizedSource: async (requestedContentId, principalUserId): Promise<TranslationSourceContent | null> => {
            const membershipCheckCache = new Map<string, Promise<boolean>>()
            const resolveMembership = (creatorId: string): Promise<boolean> => {
              let pending = membershipCheckCache.get(creatorId)
              if (!pending) {
                pending = resolveCreatorMembershipAccess(request, env, principalUserId, creatorId)
                membershipCheckCache.set(creatorId, pending)
              }
              return pending
            }
            const detailStore = dependencies.contentDetailReadStoreProvider?.(env)
            if (!detailStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            const content = await getContent(
              detailStore,
              requestedContentId,
              principalUserId,
              resolveMembership,
              (creatorId, currentContentId) =>
                resolveSingleContentPurchaseAccess(request, env, principalUserId, creatorId, currentContentId),
            )
            if (!(content.accessGranted ?? content.accessMode !== 'MEMBERS_ONLY')) {
              throw new ContentRuntimeError('PERMISSION_DENIED', 403)
            }
            if (!content.bodyRef) return null

            // Match the existing bodyContext=1 rule: a shared source object is
            // readable only when every published MEMBERS_ONLY reference allows
            // this principal. This prevents a public duplicate from bypassing a paywall.
            const contextStore = dependencies.contentContextReadStoreProvider?.(env)
            if (!contextStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            const references = await contextStore.listPublishedMembersOnlyBodyReferences(content.bodyRef, 51)
            if (references.length > 50) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            for (const reference of references) {
              if (principalUserId === reference.owner_user_id) continue
              if (!reference.creator_id) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
              const member = await resolveMembership(reference.creator_id)
              const purchased = !member
                ? await resolveSingleContentPurchaseAccess(request, env, principalUserId, reference.creator_id, reference.content_id)
                : false
              if (!member && !purchased) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
            }
            return {
              id: content.id,
              revision: content.revision,
              version: content.version,
              title: content.title,
              bodyRef: content.bodyRef,
            }
          },
        })
        const result = await service.readCurrent({
          contentId,
          principalUserId: principal.userId,
          targetLanguage,
          sourceLanguage,
        })
        return json({
          data: result ? {
            translationId: result.metadata.translationId,
            contentId: result.artifact.contentId,
            contentRevision: result.artifact.contentRevision,
            contentVersion: result.metadata.contentVersion,
            sourceLanguage: result.artifact.sourceLanguage,
            targetLanguage: result.artifact.targetLanguage,
            translatedTitle: result.artifact.title,
            translatedBody: result.artifact.body,
            status: 'READY',
            provider: result.artifact.providerId,
            model: result.artifact.providerModel,
            artifactContentType: result.metadata.artifactContentType,
            artifactSizeBytes: result.metadata.artifactSizeBytes,
            artifactSha256: result.metadata.artifactSha256,
            createdAt: result.metadata.createdAt,
          } : null,
          requestId: createRequestId(),
        })
      }

      const path = getPath(url.pathname)

      if (path && path.collectionMembers && path.id && request.method === 'GET') {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const page = await listCollectionMembers(requireStore(dependencies.membersReadStoreProvider?.(env)?.collections), principal.userId, path.id, cursor, parseListLimit(url.searchParams.get('limit')))
        return json({ data: page, schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.collectionMembers && path.id && request.method === 'POST' && !path.collectionMemberContentId) {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await attachCollectionMember(requireStore(dependencies.collectionMemberAttachStoreProvider?.(env)), principal.userId, path.id, await parseBody(request), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        }, 201)
      }

      if (path && path.collectionMembers && path.id && path.collectionMemberContentId && request.method === 'DELETE') {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await removeCollectionMember(requireStore(dependencies.collectionMemberRemoveStoreProvider?.(env)), principal.userId, path.id, path.collectionMemberContentId, requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.collectionMembers && path.id && path.collectionMemberContentId && request.method === 'PATCH') {
        const principal = requiredCreatorPrincipal(request)
        const body = await parseBody(request)
        if (!Number.isSafeInteger(body.position)) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        return json({
          data: await reorderCollectionMember(requireStore(dependencies.collectionMemberReorderStoreProvider?.(env)), principal.userId, path.id, path.collectionMemberContentId, Number(body.position), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.collections && request.method === 'POST' && path.id === undefined) {
        const principal = requiredCreatorPrincipal(request)
        const collection = await createCollection(requireStore(dependencies.collectionCreateStoreProvider?.(env)), principal.userId, await parseBody(request), requireIdempotency(request), new Date())
        return json({ data: collection, schemaVersion: '1.0', requestId: createRequestId() }, 201)
      }

      if (path && path.collections && request.method === 'GET' && path.id === undefined) {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const page = await listCreatorCollections(requireStore(dependencies.collectionListReadStoreProvider?.(env)), principal.userId, cursor, parseListLimit(url.searchParams.get('limit')))
        return json({ data: page, schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.collections && path.id && request.method === 'GET') {
        const principal = requiredCreatorPrincipal(request)
        return json({ data: await getCollection(requireStore(dependencies.collectionListReadStoreProvider?.(env)), principal.userId, path.id), schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.collections && path.id && request.method === 'PATCH') {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await updateCollection(requireStore(dependencies.collectionUpdateStoreProvider?.(env)), principal.userId, path.id, await parseBody(request), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.collections && path.id && request.method === 'DELETE') {
        const principal = requiredCreatorPrincipal(request)
        await deleteCollection(requireStore(dependencies.collectionDeleteStoreProvider?.(env)), principal.userId, path.id, requireIfMatch(request), requireIdempotency(request), new Date())
        return new Response(null, { status: 204 })
      }

      if (path && path.series && request.method === 'POST' && path.id === undefined) {
        const principal = requiredCreatorPrincipal(request)
        const series = await createSeries(requireStore(dependencies.seriesCreateStoreProvider?.(env)), principal.userId, await parseBody(request), requireIdempotency(request), new Date())
        return json({ data: series, schemaVersion: '1.0', requestId: createRequestId() }, 201)
      }

      if (path && path.seriesMembers && path.id && request.method === 'GET') {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const page = await listSeriesMembers(requireStore(dependencies.membersReadStoreProvider?.(env)?.series), principal.userId, path.id, cursor, parseListLimit(url.searchParams.get('limit')))
        return json({ data: page, schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.seriesMembers && path.id && request.method === 'POST' && !path.seriesMemberContentId) {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await attachSeriesMember(requireStore(dependencies.seriesMemberAttachStoreProvider?.(env)), principal.userId, path.id, await parseBody(request), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        }, 201)
      }

      if (path && path.seriesMembers && path.id && path.seriesMemberContentId && request.method === 'DELETE') {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await removeSeriesMember(requireStore(dependencies.seriesMemberRemoveStoreProvider?.(env)), principal.userId, path.id, path.seriesMemberContentId, requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.seriesMembers && path.id && path.seriesMemberContentId && request.method === 'PATCH') {
        const principal = requiredCreatorPrincipal(request)
        const body = await parseBody(request)
        if (!Number.isSafeInteger(body.position)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        return json({
          data: await reorderSeriesMember(requireStore(dependencies.seriesMemberReorderStoreProvider?.(env)), principal.userId, path.id, path.seriesMemberContentId, Number(body.position), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.series && request.method === 'GET' && path.id === undefined) {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const page = await listCreatorSeries(requireStore(dependencies.seriesReadStoreProvider?.(env)), principal.userId, cursor, parseListLimit(url.searchParams.get('limit')))
        return json({ data: page, schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.series && path.id && request.method === 'GET') {
        const principal = requiredCreatorPrincipal(request)
        return json({ data: await getSeries(requireStore(dependencies.seriesReadStoreProvider?.(env)), principal.userId, path.id), schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.series && path.id && request.method === 'PATCH') {
        const principal = requiredCreatorPrincipal(request)
        return json({
          data: await updateSeries(requireStore(dependencies.seriesUpdateStoreProvider?.(env)), principal.userId, path.id, await parseBody(request), requireIfMatch(request), requireIdempotency(request), new Date()),
          schemaVersion: '1.0',
          requestId: createRequestId(),
        })
      }

      if (path && path.series && path.id && request.method === 'DELETE') {
        const principal = requiredCreatorPrincipal(request)
        await deleteSeries(requireStore(dependencies.seriesDeleteStoreProvider?.(env)), principal.userId, path.id, requireIfMatch(request), requireIdempotency(request), new Date())
        return new Response(null, { status: 204 })
      }

      if (path && path.thread && path.id && request.method === 'GET') {
        let viewerUserId: string | null = null
        if (request.headers.has('X-LuckRead-Principal-User-Id') || request.headers.has('X-LuckRead-Principal-Layer')) {
          const principal = requiredPrincipal(request)
          // Low-layer signed-in users may still read public threads; only L2+
          // receives the owner-scoped draft visibility mode.
          if (hasSocialPostPermission(principal.layer)) viewerUserId = principal.userId
        }
        const thread = await listPostThread(requireStore(dependencies.postThreadReadStoreProvider?.(env)), path.id, viewerUserId)
        return json({ data: thread, schemaVersion: '1.0', requestId: createRequestId() })
      }

      if (path && path.thread && path.id && request.method === 'POST') {
        const principal = requiredSocialPostPrincipal(request)
        const body = await parseBody(request)
        const nextContentId = typeof body.nextContentId === 'string' ? body.nextContentId.trim() : ''
        const relationship = await appendPostThreadNext(requireStore(dependencies.contentRelationshipMutationStoreProvider?.(env)), principal.userId, path.id, nextContentId, requireIdempotency(request), new Date())
        return json({ data: relationship, schemaVersion: '1.0', requestId: createRequestId() }, 201)
      }

      if (path && path.relationships && path.id && request.method === 'GET' && !path.relationshipId) {
        const directionParam = url.searchParams.get('direction')?.trim() || 'out'
        if (!['out', 'in', 'both'].includes(directionParam)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const cursor = url.searchParams.get('cursor')
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const direction = directionParam as ContentRelationshipDirection
        const limit = parseListLimit(url.searchParams.get('limit'))
        const page = await listContentRelationships(
          requireStore(dependencies.contentRelationshipMutationStoreProvider?.(env)),
          path.id,
          direction,
          cursor,
          limit,
        )
        return json({
          data: {
            items: page.items,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }

      if (path && path.relationships && path.id && request.method === 'POST' && !path.relationshipId) {
        const principal = requiredCreatorPrincipal(request)
        const body = await parseBody(request)
        const relationship = await createContentRelationship(requireStore(dependencies.contentRelationshipMutationStoreProvider?.(env)), principal.userId, path.id, body, requireIdempotency(request), new Date())
        return json({ data: relationship, requestId: createRequestId() }, 201)
      }

      if (path && path.relationships && path.id && path.relationshipId && request.method === 'DELETE') {
        const principal = requiredCreatorPrincipal(request)
        const relationshipId = path.relationshipId
        const relationship = await revokeContentRelationship(requireStore(dependencies.contentRelationshipMutationStoreProvider?.(env)), principal.userId, path.id, relationshipId, requireIdempotency(request), new Date())
        return json({ data: relationship, requestId: createRequestId() })
      }

      if (path && path.revisions && path.id && request.method === 'GET' && !path.revisionId) {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        const limit = parseRevisionListLimit(url.searchParams.get('limit'))
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const revisionReadStore = dependencies.contentRevisionReadStoreProvider?.(env)
        if (!revisionReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const page = await listContentRevisions(
          revisionReadStore,
          principal.userId,
          path.id,
          cursor,
          limit,
        )
        return json({
          data: {
            items: page.items,
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }

      if (path && path.revisions && path.id && path.revisionId && request.method === 'GET' && !path.rollback) {
        const principal = requiredCreatorPrincipal(request)
        const revisionReadStore = dependencies.contentRevisionReadStoreProvider?.(env)
        if (!revisionReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        return json({
          data: await getContentRevision(
            revisionReadStore,
            principal.userId,
            path.id,
            path.revisionId,
          ),
          requestId: createRequestId(),
        })
      }

      if (path && path.revisions && path.id && path.revisionId && path.rollback && request.method === 'POST') {
        const principal = requiredCreatorPrincipal(request)
        const body = await parseBody(request)
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const result = await rollbackContentRevision(
          mutationStore,
          principal.userId,
          path.id,
          path.revisionId,
          requireIfMatch(request),
          requireIdempotency(request),
          typeof body.reason === 'string' ? body.reason : undefined,
          request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'runtime',
          new Date(),
          request.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() || undefined,
        )
        return json({
          ...result,
          requestId: createRequestId(),
        })
      }

      const usernameRedirectEligibilityMatch = /^\/internal\/content\/username-redirect-eligibility\/([^/]+)$/.exec(url.pathname)
      if (usernameRedirectEligibilityMatch) {
        if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        if (
          request.headers.get('X-LuckRead-Caller') !== 'W01' ||
          request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
          !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
          request.headers.has('Authorization') || request.headers.has('Cookie')
        ) throw new ContentRuntimeError('PERMISSION_DENIED', 403)
        if (url.search !== '') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        const ownerUserId = decodePathSegment(usernameRedirectEligibilityMatch[1] ?? '')
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ownerUserId)) throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        // W03 remains the authority; production uses the Neon context read store.
        const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
        if (!contextReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const eligible = await contextReadStore.hasPublicCreatorContent(ownerUserId)
        return json({ data: { eligible }, requestId: createRequestId() })
      }

      if (request.method === 'GET' && url.pathname === '/internal/content/creator-contents') {
        const principal = requiredCreatorPrincipal(request)
        const cursor = url.searchParams.get('cursor')
        const limitParam = url.searchParams.get('limit')
        const limit = parseListLimit(limitParam)
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        const filters = validateListFilters(url.searchParams.get('status'), url.searchParams.get('type'))
        const page = await listCreatorContents(requireStore(dependencies.creatorContentsReadStoreProvider?.(env)), principal.userId, cursor, limit, filters)
        return json({
          data: {
            items: page.items.map(item => ({
              id: item.id,
              slug: item.slug,
              contentType: item.contentType,
              state: item.state,
              version: item.version,
              revision: item.revision,
              etag: item.etag,
              title: item.title,
              accessMode: item.accessMode ?? 'PUBLIC',
              // Creator-owned views are owner-scoped; keep the current body/media.
              bodyRef: item.bodyRef,
              mediaRefs: item.mediaRefs,
              coverRef: item.coverRef,
              mediaWarning: item.mediaWarning ?? null,
              scheduledAt: item.scheduledAt,
              updatedAt: item.updatedAt,
            })),
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }

      if (request.method === 'GET' && url.pathname === '/internal/content/contents') {
        const cursor = url.searchParams.get('cursor')
        const limitParam = url.searchParams.get('limit')
        const creatorId = url.searchParams.get('creatorId')?.trim() || null
        const contentType = url.searchParams.get('type')?.trim() || null
        const status = url.searchParams.get('status')?.trim() || null
        const limit = parseListLimit(limitParam)
        if (cursor && cursor.length > 2048) throw new ContentRuntimeError('INVALID_CURSOR', 400)
        if (status !== null) {
          // Private owner-scoped social lifecycle lists never fall through to public discovery.
          if (creatorId || (contentType && contentType !== 'post')) {
            throw new ContentRuntimeError('VALIDATION_FAILED', 400)
          }
          if (status === 'DRAFT') {
            // L2+ authors may read only their own social post drafts.
            const principal = requiredSocialPostPrincipal(request)
            const page = await listCreatorContents(requireStore(dependencies.creatorContentsReadStoreProvider?.(env)), principal.userId, cursor, limit, { status: 'DRAFT', contentType: 'post' })
            return json({
              data: {
                items: page.items.map(item => ({
                  id: item.id,
                  contentType: item.contentType,
                  state: item.state,
                  version: item.version,
                  revision: item.revision,
                  etag: item.etag,
                  title: item.title,
                  accessMode: item.accessMode ?? 'PUBLIC',
                  bodyRef: item.bodyRef,
                  mediaRefs: item.mediaRefs,
                  coverRef: item.coverRef,
                mediaWarning: item.mediaWarning ?? null,
                  updatedAt: item.updatedAt,
                })),
                nextCursor: page.nextCursor,
                hasMore: page.hasMore,
              },
              requestId: createRequestId(),
            })
          }
          if (status === 'SCHEDULED') {
            // Scheduled publication is a Creator-only capability. W03 applies
            // L3/L4 and owner scope before returning any edit/cancel preconditions.
            const principal = requiredCreatorPrincipal(request)
            const page = await listCreatorContents(requireStore(dependencies.creatorContentsReadStoreProvider?.(env)), principal.userId, cursor, limit, { status: 'SCHEDULED', contentType: 'post' })
            return json({
              data: {
                items: page.items.map(item => ({
                  id: item.id,
                  contentType: item.contentType,
                  state: item.state,
                  version: item.version,
                  revision: item.revision,
                  etag: item.etag,
                  title: item.title,
                  accessMode: item.accessMode ?? 'PUBLIC',
                  bodyRef: item.bodyRef,
                  mediaRefs: item.mediaRefs,
                  coverRef: item.coverRef,
                mediaWarning: item.mediaWarning ?? null,
                  scheduledAt: item.scheduledAt,
                  updatedAt: item.updatedAt,
                })),
                nextCursor: page.nextCursor,
                hasMore: page.hasMore,
              },
              requestId: createRequestId(),
            })
          }
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        if (creatorId && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(creatorId)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        if (contentType && !['article', 'post', 'video'].includes(contentType)) {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
        const page = await listContents(requireStore(dependencies.publicContentListReadStoreProvider?.(env)), cursor, limit, creatorId, contentType as 'article' | 'post' | 'video' | null, null)
        return json({
          data: {
            items: page.items.map(item => {
              const membersOnly = item.accessMode === 'MEMBERS_ONLY'
              return {
                id: item.id,
                slug: item.slug,
                ownerUserId: item.ownerUserId,
                creatorId: item.creatorId ?? item.ownerUserId,
                contentType: item.contentType,
                state: item.state,
                version: item.version,
                etag: item.etag,
                title: item.accessMode === 'MEMBERS_ONLY' ? MEMBERS_ONLY_CONTENT_PREVIEW_TITLE : item.title,
                accessMode: item.accessMode ?? 'PUBLIC',
                // General list responses deliberately omit protected references.
                // The detail endpoint is the single request-time entitlement gate.
                bodyRef: membersOnly ? '' : item.bodyRef,
                mediaRefs: membersOnly ? [] : item.mediaRefs,
                coverRef: membersOnly ? null : item.coverRef,
                mediaWarning: membersOnly ? null : item.mediaWarning ?? null,
                scheduledAt: item.scheduledAt,
              }
            }),
            nextCursor: page.nextCursor,
            hasMore: page.hasMore,
          },
          requestId: createRequestId(),
        })
      }

      if (!path) throw new ContentRuntimeError('NOT_FOUND', 404)

      if (request.method === 'POST' && path.id && path.preflight) {
        const body = await parseBody(request)
        if (body.contentType === 'post') requiredSocialPostPrincipal(request)
        else requiredCreatorPrincipal(request)
        try {
          return json({ ...preflightContent(normalizePreflightInput(body)), requestId: createRequestId() })
        } catch {
          throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        }
      }

      if (request.method === 'POST' && path.id && path.state) {
        const principal = requiredPrincipal(request)
        const body = await parseBody(request)
        const to = body.to
        if (typeof to !== 'string') throw new ContentRuntimeError('VALIDATION_FAILED', 400)
        if (to === 'PENDING_REVIEW') {
          if (!body.preflight || typeof body.preflight !== 'object' || Array.isArray(body.preflight)) {
            throw new ContentRuntimeError('VALIDATION_FAILED', 400)
          }
          let report
          try {
            report = preflightContent(body.preflight)
          } catch {
            throw new ContentRuntimeError('VALIDATION_FAILED', 400)
          }
          if (report.verdict === 'RED') throw new ContentRuntimeError('VALIDATION_FAILED', 422)
        }
        const reason = typeof body.reason === 'string' ? body.reason : undefined
        const requestedScheduledAt =
          body.scheduledAt === undefined
            ? undefined
            : body.scheduledAt === null
              ? null
              : typeof body.scheduledAt === 'string'
                ? body.scheduledAt
                : (() => { throw new ContentRuntimeError('VALIDATION_FAILED', 400) })()
        const verifiedCreatorId = request.headers.has('X-LuckRead-Verified-Creator-Id')
          ? requireVerifiedCreatorId(request)
          : undefined
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const result = await transitionContentState(
          mutationStore,
          principal.userId,
          principal.layer,
          path.id,
          to as ContentState,
          reason,
          requireIfMatch(request),
          requireIdempotency(request),
          new Date(),
          { scheduledAt: requestedScheduledAt, preflight: body.preflight, verifiedCreatorId },
        )
        return json({ ...result, requestId: createRequestId() })
      }

      if (request.method === 'POST' && path.id === undefined) {
        const body = await parseBody(request)
        const membersOnly = body.accessMode === 'MEMBERS_ONLY'
        const requestedIpId = typeof body.ipId === 'string' ? body.ipId.trim() : null
        const hasIpAssociation = !!requestedIpId
        const principal = membersOnly || hasIpAssociation
          ? requiredCreatorPrincipal(request)
          : body.contentType === 'post'
            ? requiredSocialPostPrincipal(request)
            : requiredCreatorPrincipal(request)
        const verifiedCreatorId = membersOnly || hasIpAssociation ? requireVerifiedCreatorId(request) : undefined
        const verifiedIpAuthority = requestedIpId
          ? { ipId: requestedIpId, snapshotJson: await verifyIpAuthorityForContent(request, env, verifiedCreatorId!, requestedIpId, body.contentType === 'post' || body.contentType === 'video' ? body.contentType : 'article') }
          : undefined
        const contentCreateStore = dependencies.contentCreateStoreProvider?.(env)
        if (!contentCreateStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const content = await createContent(
          principal.userId,
          body,
          requireIdempotency(request),
          new Date(),
          request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'runtime',
          verifiedCreatorId,
          contentCreateStore,
          verifiedIpAuthority,
        )
        return json({
          id: content.id,
          slug: content.slug,
          ownerUserId: content.ownerUserId,
          creatorId: content.creatorId,
          ...(content.ipId ? { ipId: content.ipId } : {}),
          contentType: content.contentType,
          state: content.state,
          accessMode: content.accessMode ?? 'PUBLIC',
          accessGranted: true,
          version: content.version,
          etag: content.etag,
          title: content.title,
          bodyRef: content.bodyRef,
          mediaRefs: content.mediaRefs,
          coverRef: content.coverRef,
          mediaWarning: content.mediaWarning ?? null,
          requestId: createRequestId(),
        }, 201)
      }

      if (request.method === 'GET' && path.id) {
        // Published content is publicly readable; unpublished content remains owner-scoped in getContent().
        const principalUserId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() || null
        const membershipCheckCache = new Map<string, Promise<boolean>>()
        const resolveMembership = principalUserId
          ? (creatorId: string): Promise<boolean> => {
            let pending = membershipCheckCache.get(creatorId)
            if (!pending) {
              pending = resolveCreatorMembershipAccess(request, env, principalUserId, creatorId)
              membershipCheckCache.set(creatorId, pending)
            }
            return pending
          }
          : undefined
        const contentDetailReadStore = dependencies.contentDetailReadStoreProvider?.(env)
        if (!contentDetailReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const content = await getContent(
          contentDetailReadStore,
          path.id,
          principalUserId,
          resolveMembership,
          principalUserId
            ? (creatorId, contentId) => resolveSingleContentPurchaseAccess(request, env, principalUserId, creatorId, contentId)
            : undefined,
        )
        if (url.searchParams.get('bodyContext') === '1') {
          // A body object can be referenced by more than one content record.
          // Apply the strictest current membership policy across every record
          // that references these bytes, rather than letting a second PUBLIC
          // record become a side door around a MEMBERS_ONLY article.
          let bodyReferenceAllowed = true
          if (content.bodyRef) {
            const contextReadStore = dependencies.contentContextReadStoreProvider?.(env)
            if (!contextReadStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            const rows = await contextReadStore.listPublishedMembersOnlyBodyReferences(content.bodyRef, 51)
            if (rows.length > 50) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
            for (const row of rows) {
              if (principalUserId && principalUserId === row.owner_user_id) continue
              if (!principalUserId || !row.creator_id || !resolveMembership) {
                bodyReferenceAllowed = false
                break
              }
              const member = await resolveMembership(row.creator_id)
              const purchased = !member
                ? await resolveSingleContentPurchaseAccess(request, env, principalUserId, row.creator_id, row.content_id)
                : false
              if (!member && !purchased) {
                bodyReferenceAllowed = false
                break
              }
            }
          }
          const accessGranted = (content.accessGranted ?? (content.accessMode !== 'MEMBERS_ONLY')) &&
            bodyReferenceAllowed
          return json({
            contentId: content.id,
            ownerUserId: content.ownerUserId,
            accessMode: content.accessMode ?? 'PUBLIC',
            accessGranted,
            bodyRef: accessGranted ? content.bodyRef : '',
          })
        }
        return json({
          id: content.id,
          slug: content.slug,
          ...(principalUserId === content.ownerUserId ? { ownerUserId: content.ownerUserId } : {}),
          creatorId: content.creatorId,
          ...(content.ipId ? { ipId: content.ipId } : {}),
          contentType: content.contentType,
          state: content.state,
          accessMode: content.accessMode ?? 'PUBLIC',
          accessGranted: content.accessGranted ?? (content.accessMode !== 'MEMBERS_ONLY'),
          version: content.version,
          revision: content.revision,
          etag: content.etag,
          title: content.title,
          bodyRef: content.bodyRef,
          mediaRefs: content.mediaRefs,
          coverRef: content.coverRef,
          mediaWarning: content.mediaWarning ?? null,
          scheduledAt: content.scheduledAt,
          updatedAt: content.updatedAt,
          requestId: createRequestId(),
        })
      }

      if (request.method === 'PATCH' && path.id) {
        const body = await parseBody(request)
        const explicitlyChangesAccessMode = Object.hasOwn(body, 'accessMode')
        const explicitlyChangesIpId = Object.hasOwn(body, 'ipId')
        const principal = explicitlyChangesAccessMode || explicitlyChangesIpId
          ? requiredCreatorPrincipal(request)
          : body.contentType === 'post'
            ? requiredSocialPostPrincipal(request)
            : requiredCreatorPrincipal(request)
        const verifiedCreatorId = explicitlyChangesAccessMode || explicitlyChangesIpId ? requireVerifiedCreatorId(request) : undefined
        const requestedIpId = typeof body.ipId === 'string' ? body.ipId.trim() : null
        const verifiedIpAuthority = requestedIpId
          ? { ipId: requestedIpId, snapshotJson: await verifyIpAuthorityForContent(request, env, verifiedCreatorId!, requestedIpId, body.contentType === 'post' || body.contentType === 'video' ? body.contentType : 'article') }
          : undefined
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        const content = await updateContent(
          principal.userId,
          path.id,
          body,
          requireIfMatch(request),
          requireIdempotency(request),
          mutationStore,
          new Date(),
          request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'runtime',
          principal.layer,
          verifiedCreatorId,
          verifiedIpAuthority,
        )
        return json({
          id: content.id,
          slug: content.slug,
          ownerUserId: content.ownerUserId,
          creatorId: content.creatorId,
          ...(content.ipId ? { ipId: content.ipId } : {}),
          state: content.state,
          accessMode: content.accessMode ?? 'PUBLIC',
          accessGranted: true,
          version: content.version,
          etag: content.etag,
          title: content.title,
          bodyRef: content.bodyRef,
          mediaWarning: (content.accessGranted ?? (content.accessMode !== 'MEMBERS_ONLY')) ? content.mediaWarning ?? null : null,
          scheduledAt: content.scheduledAt,
          requestId: createRequestId(),
        })
      }

      if (request.method === 'DELETE' && path.id) {
        const principal = requiredSocialPostPrincipal(request)
        const mutationStore = dependencies.contentMutationStoreProvider?.(env)
        if (!mutationStore) throw new ContentRuntimeError('SERVICE_UNAVAILABLE', 503)
        await deleteContent(
          principal.userId,
          path.id,
          requireIfMatch(request),
          requireIdempotency(request),
          new Date(),
          principal.layer,
          mutationStore,
        )
        return new Response(null, { status: 204 })
      }

      throw new ContentRuntimeError('NOT_FOUND', 404)
    } catch (error) {
      return toErrorResponse(error)
    }
  },
  }
}

export default createW03ContentWorker()
