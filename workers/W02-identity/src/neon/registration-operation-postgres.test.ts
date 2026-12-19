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

  it('renews only a current, unexpired fencing lease using the database clock', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.renewLease({
      operationId: 'op-1', generation: 2, leaseToken: '00000000-0000-4000-8000-000000000001', leaseSeconds: 30,
    })).resolves.toBe(true)
    expect(query.mock.calls[0][0]).toContain('lease_expires_at > clock_timestamp()')
    expect(query.mock.calls[0][0]).toContain('lease_generation = $2')
  })

  it('claims due and expired projection events with per-event fencing tokens', async () => {
    const calls: string[] = []
    const client = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql)
        if (sql.includes('SELECT event_id')) return {
          rows: [{ eventId: '00000000-0000-4000-8000-000000000010', operationId: 'op-1',
            identityId: 'user-1', payload: { username: 'alice' }, attemptCount: 0 }],
          rowCount: 1,
        }
        if (sql.includes('UPDATE auth_registration_projection_outbox')) return {
          rows: [{ attemptCount: 1 }], rowCount: 1,
        }
        return { rows: [], rowCount: 1 }
      }),
      release: vi.fn(),
    }
    const pool = { connect: vi.fn(async () => client) }
    const store = createPostgresRegistrationOperationStore(pool as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const events = await store.claimProjectionEvents({ limit: 10, leaseSeconds: 45 })
    expect(events).toHaveLength(1)
    expect(events[0].attemptCount).toBe(1)
    expect(events[0].leaseToken).toMatch(/^[0-9a-f-]{36}$/)
    expect(calls[2]).toContain('FOR UPDATE SKIP LOCKED')
    expect(calls[2]).toContain('lease_expires_at <= clock_timestamp()')
    expect(calls.at(-1)).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rejects acknowledgement from a stale or expired projection lease', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0, rows: [] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.acknowledgeProjectionEvent({
      eventId: '00000000-0000-4000-8000-000000000010',
      leaseToken: '00000000-0000-4000-8000-000000000011',
    })).rejects.toMatchObject({ code: 'FENCED' })
    expect(query.mock.calls[0][0]).toContain("status = 'LEASED'")
    expect(query.mock.calls[0][0]).toContain('lease_expires_at > clock_timestamp()')
  })

  it('schedules projection retry and moves exhausted events to DEAD', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ status: 'PENDING' }] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ status: 'DEAD' }] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const base = {
      eventId: '00000000-0000-4000-8000-000000000010',
      leaseToken: '00000000-0000-4000-8000-000000000011',
      delaySeconds: 60, maxAttempts: 3, errorCode: 'W01_UNAVAILABLE',
    }
    await expect(store.retryProjectionEvent(base)).resolves.toBe('PENDING')
    await expect(store.retryProjectionEvent(base)).resolves.toBe('DEAD')
    expect(query.mock.calls[0][0]).toContain('attempt_count >= $4')
    expect(query.mock.calls[0][0]).toContain('lease_expires_at > clock_timestamp()')
  })

  it('replays a dead projection event without changing its stable event identity', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.replayDeadProjectionEvent('00000000-0000-4000-8000-000000000010')).resolves.toBe(true)
    expect(query.mock.calls[0][0]).toContain("status = 'DEAD'")
    expect(query.mock.calls[0][0]).not.toContain('event_id = gen_random_uuid')
  })

