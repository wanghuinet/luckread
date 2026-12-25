import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveLayer: vi.fn(),
  claim: vi.fn(),
  complete: vi.fn(),
  retry: vi.fn(),
  fail: vi.fn(),
  budget: vi.fn(),
  send: vi.fn(),
}))

vi.mock('../neon/role-assignment-postgres.js', () => ({
  resolveGlobalLayerPostgres: mocks.resolveLayer,
}))
vi.mock('../neon/unverified-registration-lifecycle-postgres.js', () => ({
  claimDueUnverifiedRegistrationLifecycleActionsPostgres: mocks.claim,
  completeClaimedUnverifiedRegistrationLifecycleActionPostgres: mocks.complete,
  retryClaimedUnverifiedRegistrationLifecycleActionPostgres: mocks.retry,
  failClaimedUnverifiedRegistrationLifecycleActionPostgres: mocks.fail,
}))
vi.mock('./email-verification-send-budget.js', () => ({
  enforceScheduledEmailVerificationSendBudget: mocks.budget,
}))
vi.mock('./resend-email.js', () => ({
  ResendEmailDeliveryError: class ResendEmailDeliveryError extends Error {
    constructor(readonly code: string, readonly retryable: boolean) { super(code); this.name = 'ResendEmailDeliveryError' }
  },
  sendResendEmail: mocks.send,
}))

import { ResendEmailDeliveryError } from './resend-email.js'
import { runUnverifiedRegistrationReminderDispatch } from './unverified-registration-lifecycle-reminders.js'

const action = {
  actionId: '4c8d1e2f-2f8a-4c99-a1e7-cc4b02a11d13',
  userId: 'user-reminder-1',
  actionKind: 'REMINDER_24H',
  claimGeneration: 1,
  claimToken: 'claim-token',
  leaseExpiresAt: new Date(),
  attemptCount: 1,
  dueAt: new Date(),
}

const candidate = () => ({
  id: 'user-reminder-1',
  email: 'reader@example.test',
  accountState: 'PENDING_VERIFICATION',
  emailVerified: false,
  createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
  databaseNow: new Date(),
})

function setupPool(row = candidate()) {
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, email')) return { rows: [row], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    }),
    release: vi.fn(),
  }
  const pool = { connect: vi.fn(async () => client) }
  return { pool, client }
}

describe('W02 unverified registration reminder delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.claim.mockResolvedValue([action])
    mocks.complete.mockResolvedValue(true)
    mocks.retry.mockResolvedValue(true)
    mocks.fail.mockResolvedValue(true)
    mocks.resolveLayer.mockResolvedValue({ decision: 'ALLOW', layer: 'L1' })
    mocks.budget.mockResolvedValue({ applicable: true, allowed: true })
    mocks.send.mockResolvedValue(undefined)
  })

  it('is disabled by default and does not claim or send reminders', async () => {
    const { pool } = setupPool()
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {})

    expect(result).toEqual({
      enabled: false, claimed: 0, sent: 0, suppressed: 0, cancelled: 0, retried: 0, failed: 0,
    })
    expect(mocks.claim).not.toHaveBeenCalled()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('sends one stable, idempotent reminder through Resend after canonical eligibility and shared budgets pass', async () => {
    const { pool, client } = setupPool()
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
      RESEND_API_KEY: 'test-api-key',
      AUTH_EMAIL_FROM: 'noreply@good.luckread.com',
      REGISTRATION_FINGERPRINT_KEY_K1: 'f'.repeat(32),
      AUTH_REGISTRATION_LIMITER: { limit: vi.fn(async () => ({ success: true })) },
    })

    expect(result.sent).toBe(1)
    expect(mocks.claim).toHaveBeenCalledWith(pool, {
      limit: 10, leaseSeconds: 300, actionKinds: ['REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D'],
    })
    expect(mocks.resolveLayer).toHaveBeenCalledOnce()
    expect(mocks.budget).toHaveBeenCalledWith('reader@example.test', expect.any(Object), pool)
    expect(mocks.send).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({
      purpose: 'registration_reminder',
      to: 'reader@example.test',
    }))
    expect(mocks.send.mock.calls[0]?.[1]?.idempotencyKey).toMatch(/^luckread-registration-reminder\/[^/]+\/[0-9a-f]{64}$/)
    expect(client.query).toHaveBeenCalledWith('BEGIN')
    expect(client.query).toHaveBeenCalledWith('COMMIT')
    expect(mocks.complete).toHaveBeenCalledOnce()
    expect(JSON.stringify(mocks.send.mock.calls)).not.toContain('verificationToken')
  })

  it('cancels every pending reminder when the canonical identity is verified', async () => {
    const { pool, client } = setupPool({ ...candidate(), emailVerified: true, accountState: 'ACTIVE' })
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
    })

    expect(result.cancelled).toBe(1)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("status = 'CANCELLED'"))).toBe(true)
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('does not send when the shared recipient budget suppresses the reminder and schedules a retry', async () => {
    const { pool } = setupPool()
    mocks.budget.mockResolvedValue({ applicable: true, allowed: false })
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
    })

    expect(result.suppressed).toBe(1)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.retry).toHaveBeenCalledWith(pool, expect.objectContaining({
      errorCode: 'REGISTRATION_REMINDER_BUDGET_SUPPRESSED',
      delaySeconds: 3600,
    }))
  })

  it('retries provider failures with the same durable action fence and bounded backoff', async () => {
    const { pool } = setupPool()
    mocks.send.mockRejectedValue(new ResendEmailDeliveryError('AUTH_REGISTRATION_REMINDER_DELIVERY_TIMEOUT', true))
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
    })

    expect(result.retried).toBe(1)
    expect(mocks.retry).toHaveBeenCalledWith(pool, expect.objectContaining({
      actionId: action.actionId,
      claimToken: action.claimToken,
      claimGeneration: action.claimGeneration,
      errorCode: 'AUTH_REGISTRATION_REMINDER_DELIVERY_TIMEOUT',
    }))
  })

  it('dead-letters permanent provider rejection instead of retrying it twelve times', async () => {
    const { pool } = setupPool()
    mocks.send.mockRejectedValue(new (await import('./resend-email.js')).ResendEmailDeliveryError('AUTH_REGISTRATION_REMINDER_DELIVERY_REJECTED', false))
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
    })

    expect(result.failed).toBe(1)
    expect(mocks.fail).toHaveBeenCalledWith(pool, expect.objectContaining({
      actionId: action.actionId,
      claimToken: action.claimToken,
      claimGeneration: action.claimGeneration,
      errorCode: 'AUTH_REGISTRATION_REMINDER_DELIVERY_REJECTED',
    }))
    expect(mocks.retry).not.toHaveBeenCalled()
  })

  it('completes an out-of-window earlier reminder without cancelling the later reminder actions', async () => {
    const late = {
      ...candidate(),
      createdAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
    }
    const { pool, client } = setupPool(late)
    const result = await runUnverifiedRegistrationReminderDispatch(pool as never, {
      W02_UNVERIFIED_REGISTRATION_REMINDERS_ENABLED: 'true',
    })

    expect(result.cancelled).toBe(1)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("status = 'CANCELLED'"))).toBe(false)
    expect(mocks.complete).toHaveBeenCalledOnce()
  })
})
