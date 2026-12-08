import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { expirePaidGroupSeatPools, GroupSeatPoolLifecycleError } from './group-seat-pool-lifecycle-postgres.js'
import { deriveGroupSeatGrantSourceId } from './group-seat-assignment-postgres.js'

const input = { now: '2027-01-08T00:00:00.000Z', limit: 20 }

function fixture(handler: (sql: string, values: unknown[]) => Record<string, unknown>[] = () => []) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const client = {
    query: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values })
      return { rows: handler(sql, values), rowCount: 1 }
    }),
    release: vi.fn(),
  }
  return { pool: { connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool, calls, client }
}

describe('W07 paid group-seat expiry lifecycle', () => {
  it('expires the pool, revokes all remaining slots, and expires each exact GROUP_SEAT grant atomically', async () => {
    const sourceId = await deriveGroupSeatGrantSourceId('pool_1:1', 'membership_1', 2)
    const f = fixture(sql => {
      if (sql.includes('FROM group_seat_pools WHERE state')) return [{ pool_id: 'pool_1', expires_at: input.now }]
      if (sql.includes('FROM group_seat_slots') && sql.includes("state='ASSIGNED'")) {
        return [{ seat_id: 'pool_1:1', w08_membership_id: 'membership_1', version: 2, beneficiary_user_id: 'user_1', entitlement_grant_id: 'grant_1' }]
      }
      if (sql.includes('FROM membership_entitlement_grants')) {
        return [{ grant_id: 'grant_1', beneficiary_id: 'user_1', source_type: 'GROUP_SEAT',
          source_id: sourceId, status: 'ACTIVE', version: 4 }]
      }
      if (sql.includes('UPDATE membership_entitlement_grants')) return [{ grant_id: 'grant_1' }]
      if (sql.includes('UPDATE group_seat_slots')) return [{ seat_id: 'pool_1:1' }, { seat_id: 'pool_1:2' }]
      if (sql.includes('UPDATE group_seat_pools')) return [{ pool_id: 'pool_1' }]
      return []
    })
    await expect(expirePaidGroupSeatPools(f.pool, input)).resolves.toEqual({
      poolsExpired: 1, seatsRevoked: 2, grantsExpired: 1,
    })
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.some(call => call.sql.includes('membership_entitlement_grant_events'))).toBe(true)
    expect(f.calls.some(call => call.sql.includes("'EXPIRED'") && call.sql.includes('group_seat_pool_events'))).toBe(true)
    expect(f.calls.some(call => call.values.includes('pool-expired:pool_1'))).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('does not mutate anything when there are no due pools (safe replay)', async () => {
    const f = fixture()
    await expect(expirePaidGroupSeatPools(f.pool, input)).resolves.toEqual({
      poolsExpired: 0, seatsRevoked: 0, grantsExpired: 0,
    })
    expect(f.calls.map(call => call.sql)).toEqual(['BEGIN', expect.stringContaining("state='ACTIVE'"), 'COMMIT'])
  })

  it('rolls back when a slot points to a grant from another source or beneficiary', async () => {
    const f = fixture(sql => {
      if (sql.includes('FROM group_seat_pools WHERE state')) return [{ pool_id: 'pool_1', expires_at: input.now }]
      if (sql.includes('FROM group_seat_slots') && sql.includes("state='ASSIGNED'")) {
        return [{ seat_id: 'pool_1:1', w08_membership_id: 'membership_1', version: 2, beneficiary_user_id: 'user_1', entitlement_grant_id: 'grant_1' }]
      }
      if (sql.includes('FROM membership_entitlement_grants')) {
        return [{ grant_id: 'grant_1', beneficiary_id: 'other_user', source_type: 'SUBSCRIPTION',
          source_id: 'subscription_1', status: 'ACTIVE', version: 1 }]
      }
      return []
    })
    await expect(expirePaidGroupSeatPools(f.pool, input)).rejects.toMatchObject({
      code: 'INTEGRITY_VIOLATION', status: 500,
    })
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.calls.some(call => call.sql.includes('UPDATE group_seat_slots'))).toBe(false)
  })

  it('rejects non-canonical timestamps and unsafe batch limits before connecting', async () => {
    const f = fixture()
    await expect(expirePaidGroupSeatPools(f.pool, { now: '2027-01-08', limit: 101 }))
      .rejects.toBeInstanceOf(GroupSeatPoolLifecycleError)
    expect(f.pool.connect).not.toHaveBeenCalled()
  })
})
