import { describe, expect, it, vi } from 'vitest'
import { createPostgresRegistrationOperationStore, RegistrationOperationStoreError } from './registration-operation-postgres.js'

describe('W02 registration operation store', () => {
  it('rejects a non-HMAC request fingerprint before touching PostgreSQL', async () => {
    const connect = vi.fn()
    const pool = { connect, query: vi.fn() }
    const store = createPostgresRegistrationOperationStore(pool as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.reserve({
      operationId: 'op-1', scope: 'register', endpoint: '/auth/register',
      idempotencyKey: 'key-1', requestFingerprint: 'sha256:plaintext',
      leaseSeconds: 30, retentionHours: 24,
    })).rejects.toBeInstanceOf(RegistrationOperationStoreError)
    expect(connect).not.toHaveBeenCalled()
  })

  it('uses one durable operation key and never stores a raw password field', async () => {
    const queries: string[] = []
    const client = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql)
        if (sql.includes('SELECT operation_id')) return { rows: [], rowCount: 0 }
        if (sql.includes('INSERT INTO auth_registration_operations')) return { rows: [{ operation_id: 'op-1' }], rowCount: 1 }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { connect: vi.fn(async () => client) }
    const store = createPostgresRegistrationOperationStore(pool as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const result = await store.reserve({
      operationId: 'op-1', scope: 'register', endpoint: '/auth/register',
      idempotencyKey: 'key-1', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
      leaseSeconds: 30, retentionHours: 24,
    })
    expect(result.kind).toBe('ACQUIRED')
    expect(queries.join(' ')).not.toMatch(/password/i)
    expect(client.release).toHaveBeenCalledOnce()
  })
})
