export type PublicIdentityProfile = {
  id: string
  username: string
  displayName: string | null
  bio: string | null
  avatar: string | null
}

export interface PublicProfileQuery {
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
}

const USER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const USERNAME_PATTERN = /^[A-Za-z0-9]{6,32}$/
const MAX_BATCH_SIZE = 100

function profileFromRow(row: Record<string, unknown> | undefined): PublicIdentityProfile | null {
  if (!row || typeof row.id !== 'string' || typeof row.username !== 'string') return null
  return {
    id: row.id,
    username: row.username,
    displayName: typeof row.name === 'string' ? row.name : null,
    bio: typeof row.bio === 'string' ? row.bio : null,
    avatar: typeof row.image === 'string' ? row.image : null,
  }
}

export async function readPublicIdentityProfile(
  database: PublicProfileQuery,
  userId: string,
): Promise<PublicIdentityProfile | null> {
  const result = await database.query<Record<string, unknown>>(
    'SELECT id, username, name, bio, image FROM "user" WHERE id = $1 AND account_state = $2 LIMIT 1',
    [userId, 'ACTIVE'],
  )
  return profileFromRow(result.rows[0])
}

export async function readPublicIdentityProfileByUsername(
  database: PublicProfileQuery,
  username: string,
): Promise<PublicIdentityProfile | null> {
  const normalized = username.trim().toLowerCase()
  if (!USERNAME_PATTERN.test(username.trim())) return null
  const result = await database.query<Record<string, unknown>>(
    'SELECT id, username, name, bio, image FROM "user" WHERE lower(username) = $1 AND account_state = $2 LIMIT 1',
    [normalized, 'ACTIVE'],
  )
  return profileFromRow(result.rows[0])
}

export function normalizePublicProfileUserIds(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > MAX_BATCH_SIZE) return null
  const ids: string[] = []
  const seen = new Set<string>()
  for (const value of input) {
    if (typeof value !== 'string') return null
    const id = value.trim()
    if (!USER_ID_PATTERN.test(id)) return null
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids
}

export async function readPublicIdentityProfiles(
  database: PublicProfileQuery,
  userIds: string[],
): Promise<PublicIdentityProfile[]> {
  if (!userIds.length) return []
  if (userIds.length > MAX_BATCH_SIZE || userIds.some((id) => !USER_ID_PATTERN.test(id))) {
    throw new Error('PUBLIC_PROFILE_BATCH_INVALID')
  }
  const result = await database.query<Record<string, unknown>>(
    'SELECT id, username, name, bio, image FROM "user" WHERE id = ANY($1::text[]) AND account_state = $2 LIMIT 100',
    [userIds, 'ACTIVE'],
  )
  const byId = new Map<string, PublicIdentityProfile>()
  for (const row of result.rows) {
    const profile = profileFromRow(row)
    if (profile) byId.set(profile.id, profile)
  }
  return userIds.flatMap((id) => {
    const profile = byId.get(id)
    return profile ? [profile] : []
  })
}

export type AuthoritativeAccountState = {
  userId: string
  accountState: string
  accountStateVersion: number
}

export async function readAuthoritativeAccountState(
  database: PublicProfileQuery,
  userId: string,
): Promise<AuthoritativeAccountState | null> {
  if (!USER_ID_PATTERN.test(userId)) return null
  const result = await database.query<Record<string, unknown>>(
    'SELECT id, account_state, account_state_version FROM "user" WHERE id = $1 LIMIT 1',
    [userId],
  )
  const row = result.rows[0]
  if (!row || typeof row.id !== 'string' || typeof row.account_state !== 'string') return null
  const version = Number(row.account_state_version)
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('ACCOUNT_STATE_VERSION_INVALID')
  return { userId: row.id, accountState: row.account_state, accountStateVersion: version }
}
