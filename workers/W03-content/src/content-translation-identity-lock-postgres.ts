import { createTranslationIdentityKey, type TranslationIdentity } from './content-translation.js'

export type TranslationIdentityLockClient = Readonly<{
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[] }>
  release(error?: Error | boolean): void
}>

export type TranslationIdentityLockPool = Readonly<{
  connect(): Promise<TranslationIdentityLockClient>
}>

/**
 * Serialize one immutable translation identity across W03 isolates.
 * A dedicated PostgreSQL session is required because advisory locks are session-scoped.
 */
export async function withPostgresTranslationIdentityLock<T>(
  pool: TranslationIdentityLockPool,
  identity: TranslationIdentity,
  work: (client: TranslationIdentityLockClient) => Promise<T>,
): Promise<T> {
  const lockKey = createTranslationIdentityKey(identity)
  const client = await pool.connect()
  let acquired = false
  let destroyClient = false

  try {
    // Bound lock contention. Provider calls must independently enforce their own timeout.
    await client.query("SET statement_timeout = '10000ms'")
    await client.query(
      'SELECT pg_advisory_lock(hashtextextended($1, 0))',
      [lockKey],
    )
    acquired = true
    await client.query("SET statement_timeout = '0'")
    return await work(client)
  } finally {
    if (acquired) {
      try {
        await client.query(
          'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
          [lockKey],
        )
      } catch {
        // Never return a session with a possibly-held advisory lock to the pool.
        destroyClient = true
      }
    }
    if (destroyClient) client.release(true)
    else client.release()
  }
}
