export type SelfIdentityProfile = {
  id: string
  username: string
  email: string
  displayName: string
  bio: string | null
  avatar: string | null
  locale: string | null
  timezone: string | null
  updatedAt: string
}

export interface SelfProfileQuery {
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>
}

type ProfileRow = {
  id: unknown; username: unknown; email: unknown; name: unknown
  bio: unknown; image: unknown; locale: unknown; timezone: unknown
  account_state: unknown
  updated_at: unknown
}

const fields = ['displayName', 'bio', 'avatar', 'locale', 'timezone'] as const

const storedText = (value: unknown, max: number, field: string): string | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || value.length > max) throw new Error('PROFILE_ROW_INVALID:' + field)
  return value
}
type MutableField = typeof fields[number]

function normalizeProfileEtag(value: string): string {
  let normalized = value.trim()
  if (normalized.startsWith('W/')) normalized = normalized.slice(2)
  if (normalized.startsWith('"') && normalized.endsWith('"')) normalized = normalized.slice(1, -1)
  return normalized
}

const nullableText = (value: unknown, max: number, field: string): string | null => {
  if (value === null) return null
  if (typeof value !== 'string') throw new Error('PROFILE_FIELD_INVALID:' + field)
  const normalized = value.trim()
  if (normalized.length > max) throw new Error('PROFILE_FIELD_TOO_LONG:' + field)
  return normalized || null
}

function mapProfile(row: ProfileRow): SelfIdentityProfile {
  if (
    typeof row.id !== 'string' || typeof row.username !== 'string' ||
    typeof row.email !== 'string' || typeof row.name !== 'string' ||
    row.account_state !== 'ACTIVE'
  ) throw new Error('PROFILE_ROW_INVALID')
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.name,
    bio: storedText(row.bio, 300, 'bio'),
    avatar: storedText(row.image, 2048, 'avatar'),
    locale: storedText(row.locale, 35, 'locale'),
    timezone: storedText(row.timezone, 64, 'timezone'),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : typeof row.updated_at === 'string' ? new Date(row.updated_at).toISOString() : (() => { throw new Error('PROFILE_ROW_INVALID:updatedAt') })(),
  }
}

export async function selfProfileEtag(profile: SelfIdentityProfile): Promise<string> {
  const snapshot = {
    username: profile.username,
    displayName: profile.displayName,
    bio: profile.bio,
    avatar: profile.avatar,
    locale: profile.locale,
    timezone: profile.timezone,
    updatedAt: profile.updatedAt,
  }
  // Include updated_at so a change-and-revert cannot revive a stale ETag.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(snapshot)))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return 'W/"' + hex + '"'
}

export async function readSelfIdentityProfile(database: SelfProfileQuery, userId: string) {
  const result = await database.query<ProfileRow>(
    'SELECT id, username, email, name, bio, image, locale, timezone, account_state, updated_at FROM "user" WHERE id = $1 AND account_state = $2 LIMIT 1',
    [userId, 'ACTIVE'],
  )
  const row = result.rows[0]
  return row ? mapProfile(row) : null
}

export async function updateSelfIdentityProfile(
  database: SelfProfileQuery,
  userId: string,
  input: Record<string, unknown>,
  expectedEtag: string,
): Promise<SelfIdentityProfile | null> {
  if (!expectedEtag || expectedEtag.length > 128) throw new Error('PROFILE_ETAG_INVALID')
  if (Object.keys(input).length === 0 || Object.keys(input).some(key => !fields.includes(key as MutableField))) {
    throw new Error('PROFILE_FIELDS_INVALID')
  }
  const current = await readSelfIdentityProfile(database, userId)
  if (!current) return null
  if (normalizeProfileEtag(await selfProfileEtag(current)) !== normalizeProfileEtag(expectedEtag)) throw new Error('PROFILE_PRECONDITION_FAILED')

  const next = {
    displayName: 'displayName' in input ? nullableText(input.displayName, 80, 'displayName') : current.displayName,
    bio: 'bio' in input ? nullableText(input.bio, 300, 'bio') : current.bio,
    avatar: 'avatar' in input ? nullableText(input.avatar, 2048, 'avatar') : current.avatar,
    locale: 'locale' in input ? nullableText(input.locale, 35, 'locale') : current.locale,
    timezone: 'timezone' in input ? nullableText(input.timezone, 64, 'timezone') : current.timezone,
  }
  if (next.displayName === null || !next.displayName.trim()) throw new Error('PROFILE_DISPLAY_NAME_REQUIRED')

  const result = await database.query<ProfileRow>(
    'UPDATE "user" SET name = $2, bio = $3, image = $4, locale = $5, timezone = $6, updated_at = NOW() WHERE id = $1 AND account_state = $7 AND name IS NOT DISTINCT FROM $8 AND bio IS NOT DISTINCT FROM $9 AND image IS NOT DISTINCT FROM $10 AND locale IS NOT DISTINCT FROM $11 AND timezone IS NOT DISTINCT FROM $12 AND updated_at = $13 RETURNING id, username, email, name, bio, image, locale, timezone, account_state, updated_at',
    [userId, next.displayName, next.bio, next.avatar, next.locale, next.timezone, 'ACTIVE', current.displayName, current.bio, current.avatar, current.locale, current.timezone, current.updatedAt],
  )
  if (!result.rows[0]) throw new Error('PROFILE_PRECONDITION_FAILED')
  return mapProfile(result.rows[0])
}
