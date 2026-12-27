import { describe, expect, it } from 'vitest'
import { withPostgresTranslationIdentityLock } from './content-translation-identity-lock-postgres.js'
import type { TranslationIdentity } from '../content-translation.js'

const identity: TranslationIdentity = {
  contentId: 'post_123',
  contentRevision: 3,
  sourceContentHash: 'a'.repeat(64),
  sourceLanguage: 'en',
  targetLanguage: 'fr',
  providerId: 'mock',
  providerModel: 'v1',
}

describe('PostgreSQL translation identity lock', () => {
  it('acquires and releases the advisory lock on the same dedicated session', async () => {
    const calls: Array<{ sql: string; values?: unknown[] }> = []
    let released: Error | boolean | undefined
    const client = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values })
        return { rows: [] }
      },
      release: (error?: Error | boolean) => { released = error },
    }
    const result = await withPostgresTranslationIdentityLock(
      { connect: async () => client },
      identity,
      async () => 'completed',
    )
    expect(result).toBe('completed')
    expect(calls.map((call) => call.sql)).toEqual([
      "SET statement_timeout = '10000ms'",
      'SELECT pg_advisory_lock(hashtextextended($1, 0))',
      "SET statement_timeout = '0'",
      'SELECT pg_advisory_unlock(hashtextextended($1, 0))',
    ])
    expect(calls[1]?.values).toEqual(calls[3]?.values)
    expect(released).toBeUndefined()
  })

  it('releases the lock and session when the protected work fails', async () => {
    const calls: string[] = []
    let released = false
    const client = {
      query: async (sql: string) => { calls.push(sql); return { rows: [] } },
      release: () => { released = true },
    }
    await expect(withPostgresTranslationIdentityLock(
      { connect: async () => client },
      identity,
      async () => { throw new Error('provider failed') },
    )).rejects.toThrow('provider failed')
    expect(calls).toContain('SELECT pg_advisory_unlock(hashtextextended($1, 0))')
    expect(released).toBe(true)
  })

  it('destroys a session when advisory unlock fails', async () => {
    let releaseArgument: Error | boolean | undefined
    const client = {
      query: async (sql: string) => {
        if (sql.includes('pg_advisory_unlock')) throw new Error('connection lost')
        return { rows: [] }
      },
      release: (error?: Error | boolean) => { releaseArgument = error },
    }
    await expect(withPostgresTranslationIdentityLock(
      { connect: async () => client },
      identity,
      async () => 'completed',
    )).resolves.toBe('completed')
    expect(releaseArgument).toBe(true)
  })
})
