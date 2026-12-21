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
        if (sql.includes('INSERT INTO auth_registration_operations')) return { rows: [{ operation_id: 'op-1', createdAt: '2026-12-20T00:00:00.000Z' }], rowCount: 1 }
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
        if (sql.includes('SELECT o.event_id')) return {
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
    const events = await store.claimProjectionEvents({ limit: 10, leaseSeconds: 45, maxAttempts: 5 })
    expect(events).toHaveLength(1)
    expect(events[0].attemptCount).toBe(1)
    expect(events[0].leaseToken).toMatch(/^[0-9a-f-]{36}$/)
    expect(calls[3]).toContain("op.state = 'COMPLETED'")
    expect(calls[3]).toContain('FOR UPDATE OF o SKIP LOCKED')
    expect(calls[3]).toContain('lease_expires_at <= clock_timestamp()')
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

  it('re-reads a concurrent idempotency insert and rejects a different fingerprint', async () => {
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // initial SELECT
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // INSERT lost ON CONFLICT race
        .mockResolvedValueOnce({ rows: [{
          operationId: 'existing-op', fingerprint: 'hmac-sha256:k1:' + 'b'.repeat(64),
          state: 'IN_PROGRESS', generation: '1', leaseExpired: false, retentionExpired: false,
          identityId: null, createdAt: '2026-12-20T00:00:00.000Z', responseStatus: null, responseBody: null,
        }], rowCount: 1 }) // authoritative re-read
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }), // COMMIT
      release: vi.fn(),
    }
    const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const result = await store.reserve({
      operationId: 'new-op', scope: 'register', endpoint: '/auth/register',
      idempotencyKey: 'same-key', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
      leaseSeconds: 30, retentionHours: 24,
    })
    expect(result).toEqual({ kind: 'KEY_CONFLICT' })
    expect(client.query).toHaveBeenCalledTimes(4)
  })

  it('does not replay or recycle an expired idempotency key', async () => {
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SET LOCAL
        .mockResolvedValueOnce({ rows: [{
          operationId: 'expired-op', fingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
          state: 'COMPLETED', generation: '1', leaseExpired: true, retentionExpired: true,
          identityId: 'user-1', createdAt: '2026-12-20T00:00:00.000Z', responseStatus: 202, responseBody: { userId: 'user-1' },
        }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    }
    const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const result = await store.reserve({
      operationId: 'new-op', scope: 'register', endpoint: '/auth/register',
      idempotencyKey: 'old-key', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
      leaseSeconds: 30, retentionHours: 24,
    })
    expect(result).toEqual({ kind: 'EXPIRED' })
  })

  it('recovers a FAILED operation under a new fenced lease as IN_PROGRESS', async () => {
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SET LOCAL
        .mockResolvedValueOnce({ rows: [{
          operationId: 'failed-op', fingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
          state: 'FAILED', generation: '1', leaseExpired: true, retentionExpired: false,
          identityId: null, createdAt: '2026-12-20T00:00:00.000Z', responseStatus: null, responseBody: null,
        }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ generation: '2', state: 'IN_PROGRESS', identityId: null, createdAt: '2026-12-20T00:00:00.000Z' }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    }
    const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    const result = await store.reserve({
      operationId: 'new-op', scope: 'register', endpoint: '/auth/register',
      idempotencyKey: 'failed-key', requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
      leaseSeconds: 30, retentionHours: 24,
    })
    expect(result).toMatchObject({ kind: 'ACQUIRED', state: 'IN_PROGRESS', generation: 2 })
    expect(client.query.mock.calls[3][0]).toContain("CASE WHEN state = 'FAILED' THEN 'IN_PROGRESS'")
  })

  it('records the materialized W02 identity under the current fencing lease without creating a projection event', async () => {
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SET LOCAL
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // fenced identity state transition
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }), // COMMIT
      release: vi.fn(),
    }
    const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.recordIdentityMaterialized({
      operationId: 'op-1',
      generation: 2,
      leaseToken: '00000000-0000-4000-8000-000000000011',
      identityId: 'user-1',
    })).resolves.toBeUndefined()
    expect(client.query.mock.calls[2][0]).toContain("state = 'IDENTITY_CREATED'")
    expect(client.query.mock.calls[2][0]).toContain('lease_generation = $2')
    expect(client.query.mock.calls[2][0]).toContain('identity_id = $4')
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('auth_registration_projection_outbox'))).toBe(false)
    expect(client.query.mock.calls.at(-1)?.[0]).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('terminalizes expired projection leases after the configured attempt budget', async () => {
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SET LOCAL
        .mockResolvedValueOnce({ rows: [], rowCount: 2 }) // terminalize exhausted leases
        .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // claim query
        .mockResolvedValueOnce({ rows: [], rowCount: 1 }), // COMMIT
      release: vi.fn(),
    }
    const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await expect(store.claimProjectionEvents({ limit: 10, leaseSeconds: 30, maxAttempts: 3 })).resolves.toEqual([])
    expect(client.query.mock.calls[2][0]).toContain("status = 'DEAD'")
    expect(client.query.mock.calls[2][0]).toContain('attempt_count >= $1')
    expect(client.query.mock.calls[3][0]).toContain('attempt_count < $2')
  })

  it('releases the lease immediately only after a retryable Turnstile challenge DENY', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await store.fail({
      operationId: 'op-1', generation: 2,
      leaseToken: '00000000-0000-4000-8000-000000000011',
      failureCode: 'TURNSTILE_CHALLENGE_REJECTED',
    })
    const sql = query.mock.calls[0][0]
    expect(sql).toContain("state = 'FAILED'")
    expect(sql).toContain("state = 'IN_PROGRESS' AND operation.identity_id IS NULL")
    expect(sql).toContain('operation.lease_expires_at > clock_timestamp()')
    expect(sql).toContain('lease_expires_at = CASE WHEN EXISTS')
    expect(sql).toContain('FROM auth_registration_risk_decisions risk')
    expect(sql).toContain('risk.operation_id = operation.operation_id')
    expect(sql).toContain('risk.lease_generation = operation.lease_generation')
    expect(sql).toContain("risk.outcome = 'DENY'")
    expect(sql).toContain("risk.reason_codes ?| ARRAY['TURNSTILE_CHALLENGE_REJECTED', 'CHALLENGE_MISSING_OR_INVALID_SIZE']")
    expect(sql).toContain('ELSE operation.lease_expires_at END')
    expect(sql).not.toContain("risk.outcome IN ('DENY', 'INDETERMINATE')")
  })

  it('keeps the original lease after global quota denial, provider uncertainty, ALLOW or missing risk evidence', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] })
    const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
    await store.fail({
      operationId: 'op-1', generation: 2,
      leaseToken: '00000000-0000-4000-8000-000000000011',
      failureCode: 'GLOBAL_REGISTRATION_BUDGET_EXCEEDED',
    })
    const sql = query.mock.calls[0][0]
    expect(sql).toContain("risk.outcome = 'DENY'")
    expect(sql).toContain("risk.reason_codes ?| ARRAY['TURNSTILE_CHALLENGE_REJECTED', 'CHALLENGE_MISSING_OR_INVALID_SIZE']")
    expect(sql).toContain('ELSE operation.lease_expires_at END')
  })

it('rejects secret-bearing or noncanonical completion replay bodies before persistence', async () => {
  const query = vi.fn()
  const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
  await expect(store.complete({
    operationId: 'op-1', generation: 1,
    leaseToken: '00000000-0000-4000-8000-000000000011',
    responseStatus: 201,
    responseBody: {
      userId: 'user-1',
      accountState: 'PENDING_VERIFICATION',
      verificationToken: 'must-not-persist',
    },
  })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  expect(query).not.toHaveBeenCalled()
})

it('persists only the minimal registration replay response under the current lease', async () => {
  const query = vi.fn().mockResolvedValue({ rowCount: 1, rows: [] })
  const store = createPostgresRegistrationOperationStore({ query } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
  await store.complete({
    operationId: 'op-1', generation: 2,
    leaseToken: '00000000-0000-4000-8000-000000000011',
    responseStatus: 201,
    responseBody: { userId: 'user-1', accountState: 'PENDING_VERIFICATION' },
  })
  expect(query).toHaveBeenCalledOnce()
  expect(query.mock.calls[0][0]).toContain("state = 'COMPLETED'")
  expect(query.mock.calls[0][1][4]).toBe(JSON.stringify({
    userId: 'user-1',
    accountState: 'PENDING_VERIFICATION',
  }))
})

it('persists an append-only, versioned risk decision under the current operation lease', async () => {
  const client = {
    query: vi.fn()
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // BEGIN
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // SET LOCAL
      .mockResolvedValueOnce({ rows: [{ decisionId: '00000000-0000-4000-8000-000000000099' }], rowCount: 1 }) // INSERT
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }), // COMMIT
    release: vi.fn(),
  }
  const store = createPostgresRegistrationOperationStore({ connect: vi.fn(async () => client) } as unknown as Parameters<typeof createPostgresRegistrationOperationStore>[0])
  await expect(store.recordRiskDecision({
    operationId: 'op-1',
    generation: 2,
    leaseToken: '00000000-0000-4000-8000-000000000011',
    decisionId: '00000000-0000-4000-8000-000000000099',
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'ALLOW',
    reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'],
    expiresInSeconds: 900,
  })).resolves.toBeUndefined()
  expect(client.query.mock.calls[2][0]).toContain('auth_registration_risk_decisions')
  expect(client.query.mock.calls[2][0]).toContain('lease_generation')
  expect(client.query.mock.calls[2][0]).toContain('lease_token')
  const serialized = JSON.stringify(client.query.mock.calls)
  expect(serialized).not.toContain('person@example')
  expect(serialized).not.toContain('203.0.113')
  expect(client.query.mock.calls.at(-1)?.[0]).toBe('COMMIT')
  expect(client.release).toHaveBeenCalledOnce()
})

