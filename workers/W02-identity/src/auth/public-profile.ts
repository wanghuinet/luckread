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

export async function readPublicIdentityProfile(
  database: PublicProfileQuery,
  userId: string,
): Promise<PublicIdentityProfile | null> {
  const result = await database.query<{
    id: unknown
    username: unknown
    name: unknown
    bio: unknown
    image: unknown
  }>(
    'SELECT id, username, name, bio, image FROM "user" WHERE id = $1 AND account_state = $2 LIMIT 1',
    [userId, 'ACTIVE'],
  )
  const row = result.rows[0]
  if (!row || typeof row.id !== 'string' || typeof row.username !== 'string') return null
  return {
    id: row.id,
    username: row.username,
    displayName: typeof row.name === 'string' ? row.name : null,
    bio: typeof row.bio === 'string' ? row.bio : null,
    avatar: typeof row.image === 'string' ? row.image : null,
  }
}
