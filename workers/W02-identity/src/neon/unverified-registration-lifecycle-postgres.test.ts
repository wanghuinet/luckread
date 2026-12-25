import { describe, expect, it, vi } from 'vitest'
import {
  cancelUnverifiedRegistrationLifecycleActionsPostgres,
  claimDueUnverifiedRegistrationLifecycleActionsPostgres,
  completeClaimedUnverifiedRegistrationLifecycleActionPostgres,
  failClaimedUnverifiedRegistrationLifecycleActionPostgres,
  retryClaimedUnverifiedRegistrationLifecycleActionPostgres,
  scheduleUnverifiedRegistrationLifecycleActionsPostgres,
} from './unverified-registration-lifecycle-postgres.js'

describe('W02 unverified registration lifecycle persistence', () => {
  it('schedules four idempotent actions from canonical created_at', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ identityCount: 1, eligible: 1, actionCount: 4 }], rowCount: 4 })
    const result = await scheduleUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, 'user-1')
    expect(result).toBe(4)
    expect(query.mock.calls[0][0]).toContain('u.created_at + plan.delay')
    expect(query.mock.calls[0][0]).toContain('ON CONFLICT (user_id, action_kind) DO NOTHING')
    expect(query.mock.calls[0][1]).toEqual(['user-1'])
  })

  it('fails closed when the newly created identity is absent', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ identityCount: 0, eligible: 0, actionCount: 0 }] })
    await expect(scheduleUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, 'user-1'))
      .rejects.toMatchObject({ code: 'SCHEDULE_INCOMPLETE' })
  })


  it('does not fail or recreate expiry work when a duplicate hook sees an already-verified identity', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ identityCount: 1, eligible: 0, actionCount: 0 }] })
    const result = await scheduleUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, 'user-verified')
    expect(result).toBe(0)
  })

  it('fails closed when an eligible pending identity has an incomplete action schedule', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ identityCount: 1, eligible: 1, actionCount: 3 }] })
    await expect(scheduleUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, 'user-1'))
      .rejects.toMatchObject({ code: 'SCHEDULE_INCOMPLETE' })
  })

  it('cancels scheduled and claimed work when verification wins', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 4 })
    const result = await cancelUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, 'user-1')
    expect(result).toBe(4)
    expect(query.mock.calls[0][0]).toContain("status IN ('SCHEDULED', 'CLAIMED')")
    expect(query.mock.calls[0][0]).toContain('claim_token = NULL')
  })

  it('claims due rows with SKIP LOCKED and increments fencing generation', async () => {
    const rows = [{ actionId: 'a1', userId: 'user-1', actionKind: 'REMINDER_24H', claimGeneration: '1', claimToken: 'token', leaseExpiresAt: new Date(), attemptCount: 1, dueAt: new Date() }]
    const query = vi.fn().mockResolvedValue({ rows })
    const result = await claimDueUnverifiedRegistrationLifecycleActionsPostgres({ query } as never)
    expect(result).toEqual([{ ...rows[0], claimGeneration: 1 }])
    expect(query.mock.calls[0][0]).toContain('FOR UPDATE SKIP LOCKED')
    expect(query.mock.calls[0][0]).toContain('claim_generation = a.claim_generation + 1')
    expect(query.mock.calls[0][0]).toContain('attempt_count < 12')
    expect(query.mock.calls[0][0]).toContain("status = 'DEAD'")
    expect(query.mock.calls[0][0]).toContain('user_id IS NULL')
    expect(query.mock.calls[0][1]).toEqual([25, 300, null])
  })

  it('limits dispatcher claims to reminder action kinds and applies the provider idempotency expiry guard', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] })
    await claimDueUnverifiedRegistrationLifecycleActionsPostgres({ query } as never, {
      limit: 10,
      leaseSeconds: 300,
      actionKinds: ['REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D'],
    })
    expect(query.mock.calls[0][0]).toContain('action_kind = ANY($3::text[])')
    expect(query.mock.calls[0][0]).toContain("updated_at <= clock_timestamp() - INTERVAL '23 hours'")
    expect(query.mock.calls[0][1]).toEqual([10, 300, ['REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D']])
  })

  it('rejects stale claim tokens when completing work', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 0 })
    const result = await completeClaimedUnverifiedRegistrationLifecycleActionPostgres({ query } as never, {
      actionId: 'a1', claimToken: 'stale-token', claimGeneration: 1,
    })
    expect(result).toBe(false)
    expect(query.mock.calls[0][0]).toContain('claim_token = $2 AND claim_generation = $3')
  })

  it('dead-letters a non-retryable action only for the current lease owner', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1 })
    const result = await failClaimedUnverifiedRegistrationLifecycleActionPostgres({ query } as never, {
      actionId: 'a1', claimToken: 'current-token', claimGeneration: 2, errorCode: 'AUTH_EMAIL_DELIVERY_REJECTED',
    })
    expect(result).toBe(true)
    expect(query.mock.calls[0][0]).toContain("status = 'DEAD'")
    expect(query.mock.calls[0][0]).toContain('claim_token = $2 AND claim_generation = $3')
    await expect(failClaimedUnverifiedRegistrationLifecycleActionPostgres({ query } as never, {
      actionId: 'a1', claimToken: 'current-token', claimGeneration: 2, errorCode: 'invalid code',
    })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('retries only the current lease owner and validates backoff/error codes', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 1 })
    const result = await retryClaimedUnverifiedRegistrationLifecycleActionPostgres({ query } as never, {
      actionId: 'a1', claimToken: 'current-token', claimGeneration: 2, delaySeconds: 60, errorCode: 'PROVIDER_TEMPORARY',
    })
    expect(result).toBe(true)
    expect(query.mock.calls[0][0]).toContain("CASE WHEN attempt_count >= 12 THEN 'DEAD'")
    await expect(retryClaimedUnverifiedRegistrationLifecycleActionPostgres({ query } as never, {
      actionId: 'a1', claimToken: 'current-token', claimGeneration: 2, delaySeconds: 0, errorCode: 'bad code',
    })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
