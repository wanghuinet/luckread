export type CanonicalMentionTarget = { userId: string; handle: string }

export interface MentionIdentityQuery {
  query<T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>
}

const HANDLE_PATTERN = /^[a-z0-9]{6,32}$/
const USER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function normalizeMentionHandles(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > 20) return null
  const handles: string[] = []
  const seen = new Set<string>()
  for (const value of input) {
    if (typeof value !== 'string') return null
    const handle = value.trim().normalize('NFC').toLowerCase()
    if (!HANDLE_PATTERN.test(handle)) return null
    if (!seen.has(handle)) {
      seen.add(handle)
      handles.push(handle)
    }
  }
  return handles
}

/** Resolve handles against Better Auth's canonical user table in one bounded query. */
export async function resolveCanonicalMentionTargets(
  database: MentionIdentityQuery,
  handles: string[],
): Promise<CanonicalMentionTarget[]> {
  if (!handles.length) return []
  const result = await database.query<{ id: unknown; username: unknown }>(
    'SELECT id, username FROM "user" WHERE lower(username) = ANY($1::text[]) AND account_state = $2 ORDER BY lower(username) ASC LIMIT 20',
    [handles, 'ACTIVE'],
  )
  const byHandle = new Map<string, CanonicalMentionTarget>()
  for (const row of result.rows) {
    if (typeof row.id !== 'string' || !USER_ID_PATTERN.test(row.id) ||
        typeof row.username !== 'string' || !HANDLE_PATTERN.test(row.username.toLowerCase())) continue
    byHandle.set(row.username.toLowerCase(), { userId: row.id, handle: row.username })
  }
  return handles.flatMap((handle) => {
    const target = byHandle.get(handle)
    return target ? [target] : []
  })
}
