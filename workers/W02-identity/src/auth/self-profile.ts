export type SelfIdentityProfile = {
  id: string
  username: string
  email: string
  displayName: string
  bio: string | null
  avatar: string | null
  locale: string | null
  timezone: string | null
}

export interface SelfProfileQuery {
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>
}

type ProfileRow = {
  id: unknown; username: unknown; email: unknown; name: unknown
  bio: unknown; image: unknown; locale: unknown; timezone: unknown
  account_state: unknown
}

const fields = ['displayName', 'bio', 'avatar', 'locale', 'timezone'] as const
type MutableField = typeof fields[number]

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
    bio: nullableText(row.bio, 300, 'bio'),
    avatar: nullableText(row.image, 2048, 'avatar'),
    locale: nullableText(row.locale, 35, 'locale'),
    timezone: nullableText(row.timezone, 64, 'timezone'),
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
  }
  // Keep byte-for-byte parity with W01's established profile ETag contract.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(snapshot)))
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  return 'W/"' + hex + '"'
}

export async function readSelfIdentityProfile(database: SelfProfileQuery, userId: string) {
  const result = await database.query<ProfileRow>(
    'SELECT id, username, email, name, bio, image, locale, timezone, account_state FROM "user" WHERE id = $1 AND account_state = $2 LIMIT 1',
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
  if (await selfProfileEtag(current) !== expectedEtag) throw new Error('PROFILE_PRECONDITION_FAILED')

  const next = {
    displayName: 'displayName' in input ? nullableText(input.displayName, 80, 'displayName') : current.displayName,
    bio: 'bio' in input ? nullableText(input.bio, 300, 'bio') : current.bio,
    avatar: 'avatar' in input ? nullableText(input.avatar, 2048, 'avatar') : current.avatar,
    locale: 'locale' in input ? nullableText(input.locale, 35, 'locale') : current.locale,
    timezone: 'timezone' in input ? nullableText(input.timezone, 64, 'timezone') : current.timezone,
  }
  if (next.displayName === null) throw new Error('PROFILE_DISPLAY_NAME_REQUIRED')

  const result = await database.query<ProfileRow>(
    'UPDATE "user" SET name = $2, bio = $3, image = $4, locale = $5, timezone = $6, updated_at = NOW() WHERE id = $1 AND account_state = $7 AND name IS NOT DISTINCT FROM $8 AND bio IS NOT DISTINCT FROM $9 AND image IS NOT DISTINCT FROM $10 AND locale IS NOT DISTINCT FROM $11 AND timezone IS NOT DISTINCT FROM $12 RETURNING id, username, email, name, bio, image, locale, timezone, account_state',
    [userId, next.displayName, next.bio, next.avatar, next.locale, next.timezone, 'ACTIVE', current.displayName, current.bio, current.avatar, current.locale, current.timezone],
  )
  if (!result.rows[0]) throw new Error('PROFILE_PRECONDITION_FAILED')
  return mapProfile(result.rows[0])
}
