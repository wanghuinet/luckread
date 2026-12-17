import { getPayload } from 'payload'

import config from '@payload-config'
import { callW02 } from '../auth/w02-session-client.js'

type JsonRecord = Record<string, unknown>

export type PublicAuthorProjection = {
  id: string
  username: string
  displayName: string | null
  avatar: string | null
}

const MAX_AUTHOR_IDS_PER_PAGE = 200
const MAX_AUTHOR_IDS_PER_QUERY = 50
const isCanonicalIdentityId = (id: string): boolean => /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id)

const asRecord = (value: unknown): JsonRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : null

const normalizedId = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const id = String(value).trim()
  return id && id.length <= 128 ? id : null
}

const stringValue = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null


const authorIdOnly = (value: unknown): JsonRecord | null => {
  const record = asRecord(value)
  const id = normalizedId(record?.id)
  return id ? { id } : null
}


async function loadPublicAuthors(ids: string[]): Promise<Map<string, PublicAuthorProjection>> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)))
    .slice(0, MAX_AUTHOR_IDS_PER_PAGE)
  const byLookupId = new Map<string, PublicAuthorProjection>()
  if (!uniqueIds.length) return byLookupId

  // Numeric IDs are legacy Payload relationship IDs. Read only the immutable
  // identityId mapping from that content projection; all public profile fields
  // are fetched from W02 / Better Auth below.
  const legacyIds = uniqueIds.filter((id) => /^[0-9]+$/.test(id))
  const legacyIdentityById = new Map<string, string>()
  if (legacyIds.length) {
    const payload = await getPayload({ config })
    for (let offset = 0; offset < legacyIds.length; offset += MAX_AUTHOR_IDS_PER_QUERY) {
      const batch = legacyIds.slice(offset, offset + MAX_AUTHOR_IDS_PER_QUERY)
      const result = await payload.find({
        collection: 'users',
        where: { id: { in: batch } },
        depth: 0,
        limit: batch.length,
        overrideAccess: true,
        select: { id: true, identityId: true } as any,
      })
      for (const doc of result.docs) {
        const record = asRecord(doc)
        const payloadId = normalizedId(record?.id)
        const identityId = normalizedId(record?.identityId)
        if (payloadId && identityId && isCanonicalIdentityId(identityId)) legacyIdentityById.set(payloadId, identityId)
      }
    }
  }

  const identityIds = Array.from(new Set([
    ...uniqueIds.filter((id) => !/^[0-9]+$/.test(id) && isCanonicalIdentityId(id)),
    ...legacyIdentityById.values(),
  ]))
  const profilesByIdentityId = new Map<string, PublicAuthorProjection>()
  for (let offset = 0; offset < identityIds.length; offset += 100) {
    const batch = identityIds.slice(offset, offset + 100)
    const path = '/internal/identity/profiles/resolve'
    const response = await callW02(path, {
      request: new Request('https://luckread-w02.internal' + path, {
        method: 'POST',
        headers: {
          'X-LuckRead-Caller': 'W01',
          'X-LuckRead-Transport-Version': '1.0',
        },
      }),
      method: 'POST',
      body: { userIds: batch },
      timeoutMs: 5_000,
      headers: {
        'X-LuckRead-Caller': 'W01',
        'X-LuckRead-Transport-Version': '1.0',
      },
    })
    let envelope: unknown = null
    try { envelope = await response.json() } catch {}
    const data = envelope && typeof envelope === 'object'
      ? (envelope as { data?: unknown }).data
      : null
    if (!response.ok || !Array.isArray(data)) throw new Error('W02_PUBLIC_AUTHOR_LOOKUP_UNAVAILABLE')

    for (const item of data) {
      const profile = asRecord(item)
      const id = normalizedId(profile?.id)
      const username = stringValue(profile?.username)
      if (!id || !username) continue
      profilesByIdentityId.set(id, {
        id,
        username,
        displayName: stringValue(profile?.displayName),
        avatar: stringValue(profile?.avatar),
      })
    }
  }

  for (const id of uniqueIds) {
    if (/^[0-9]+$/.test(id)) {
      const identityId = legacyIdentityById.get(id)
      const profile = identityId ? profilesByIdentityId.get(identityId) : null
      if (profile) byLookupId.set(id, { ...profile, id })
      continue
    }
    const profile = profilesByIdentityId.get(id)
    if (profile) byLookupId.set(id, profile)
  }
  return byLookupId
}

const contentAuthorIds = (item: JsonRecord): string[] => {
  const creator = asRecord(item.creator)
  const author = asRecord(item.author)
  return [
    item.creatorId,
    item.ownerUserId,
    creator?.id,
    creator?.userId,
    author?.id,
    author?.userId,
  ].map(normalizedId).filter((id): id is string => id !== null)
}

const commentAuthorIds = (item: JsonRecord): string[] => {
  const id = normalizedId(item.authorUserId)
  return id ? [id] : []
}

const usableList = (value: unknown): { root: JsonRecord; container: JsonRecord; items: JsonRecord[]; nested: boolean } | null => {
  const root = asRecord(value)
  if (!root) return null
  const data = asRecord(root.data)
  if (data && Array.isArray(data.items)) {
    const items = data.items.map(asRecord)
    if (items.some((item) => !item)) return null
    return { root, container: data, items: items as JsonRecord[], nested: true }
  }
  if (Array.isArray(root.items)) {
    const items = root.items.map(asRecord)
    if (items.some((item) => !item)) return null
    return { root, container: root, items: items as JsonRecord[], nested: false }
  }
  return null
}

async function enrichListAuthors(
  response: Response,
  options: {
    idsForItem: (item: JsonRecord) => string[]
    outputField: 'creator' | 'author'
    shouldEnrich: (item: JsonRecord) => boolean
  },
): Promise<Response> {
  if (!response.ok) return response

  let value: unknown
  try {
    value = await response.clone().json()
  } catch {
    return response
  }

  const list = usableList(value)
  if (!list) return response

  const relevantItems = list.items.filter(options.shouldEnrich)
  if (!relevantItems.length) return response
  const ids = relevantItems.flatMap(options.idsForItem)
  if (!ids.length) return response

  const buildResponse = (items: JsonRecord[]): Response => {
    const updatedContainer = { ...list.container, items }
    const output = list.nested
      ? { ...list.root, data: updatedContainer }
      : updatedContainer
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    headers.delete('content-encoding')
    headers.delete('etag')
    return new Response(JSON.stringify(output), {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }

  const withoutUntrustedProfiles = (): Response => {
    const items = list.items.map((item) => {
      if (!options.shouldEnrich(item)) return item
      if (options.outputField === 'author') {
        const idOnly = authorIdOnly(item.author)
        return idOnly ? { ...item, author: idOnly } : item
      }
      const creator = asRecord(item.creator)
      const author = asRecord(item.author)
      const existing = creator ?? author
      const idOnly = authorIdOnly(existing)
      if (!idOnly) return item
      return { ...item, [creator ? 'creator' : 'author']: idOnly }
    })
    return buildResponse(items)
  }

  try {
    const authors = await loadPublicAuthors(ids)
    const items = list.items.map((item) => {
      if (!options.shouldEnrich(item)) return item
      const author = options.idsForItem(item)
        .map((id) => authors.get(id))
        .find((candidate): candidate is PublicAuthorProjection => Boolean(candidate))
      if (!author) {
        if (options.outputField === 'author') {
          const idOnly = authorIdOnly(item.author)
          return idOnly ? { ...item, author: idOnly } : item
        }
        const creator = asRecord(item.creator)
        const existingAuthor = asRecord(item.author)
        const idOnly = authorIdOnly(creator ?? existingAuthor)
        if (!idOnly) return item
        return { ...item, [creator ? 'creator' : 'author']: idOnly }
      }
      return { ...item, [options.outputField]: author }
    })
    return buildResponse(items)
  } catch {
    // Never return stale Payload profile fields when W02 is unavailable.
    // Preserve the content page and immutable author ID only.
    return withoutUntrustedProfiles()
  }
}

/** Enrich one content page with batched public author metadata. */
export function enrichContentListAuthors(response: Response): Promise<Response> {
  return enrichListAuthors(response, {
    idsForItem: contentAuthorIds,
    outputField: 'creator',
    shouldEnrich: (item) => contentAuthorIds(item).length > 0,
  })
}

/** Enrich one comment page with batched public author metadata. */
export function enrichCommentListAuthors(response: Response): Promise<Response> {
  return enrichListAuthors(response, {
    idsForItem: commentAuthorIds,
    outputField: 'author',
    shouldEnrich: (item) => commentAuthorIds(item).length > 0,
  })
}
