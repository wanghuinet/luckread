import type { Pool } from 'pg'

const USERNAME_PATTERN = /^[A-Za-z0-9]{6,32}$/

export type UsernameRedirectTarget = {
  targetUsername: string
}

/**
 * Resolve a live previous-username lease from W02's canonical Better Auth
 * account state. The current username is rechecked against the committed
 * change row so stale or reclaimed handles can never redirect to another user.
 */
export async function resolveUsernameRedirectTarget(
  pool: Pick<Pool, 'query'>,
  sourceUsername: string,
  now = new Date(),
): Promise<UsernameRedirectTarget | null> {
  const normalized = sourceUsername.trim().normalize('NFC').toLowerCase()
  if (!USERNAME_PATTERN.test(sourceUsername.trim())) return null

  const result = await pool.query<{ targetUsername: string }>(
    'SELECT u.username AS "targetUsername" ' +
      'FROM auth_username_change_state s ' +
      'JOIN "user" u ON u.id = s.user_id ' +
      'WHERE s.previous_username_normalized = $1 ' +
      'AND s.previous_username_expires_at > $2 ' +
      'AND s.redirect_eligible = TRUE ' +
      'AND u.account_state = \'ACTIVE\' ' +
      'AND lower(u.username) = lower(s.changed_username) ' +
      'LIMIT 1',
    [normalized, now],
  )
  const targetUsername = result.rows[0]?.targetUsername
  if (typeof targetUsername !== 'string' || !USERNAME_PATTERN.test(targetUsername)) return null
  if (targetUsername.toLowerCase() === normalized) return null
  return { targetUsername }
}
