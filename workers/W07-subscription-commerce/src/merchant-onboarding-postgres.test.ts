import { describe, expect, it, vi } from 'vitest'
import { createMerchantOnboardingPostgres, MerchantOnboardingError } from './merchant-onboarding-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const command = {
  creatorId: 'creator_123',
  requestedByUserId: 'user_123',
  idempotencyKey: 'merchant_onboarding_001',
  input: { merchantType: 'INDIVIDUAL', displayName: 'Creator Studio', identityRef: 'kyc-case:opaque-123' },
  now: '2026-12-01T07:00:00.000Z',
}

function mockPool(existingRows: Record<string, unknown>[] = []) {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('SELECT a.association_id')) return { rows: existingRows, rowCount: existingRows.length }
    return { rows: [], rowCount: 1 }
  })
  const client = { query, release: vi.fn() }
  const pool = { query, connect: vi.fn(async () => client) }
  return { pool: pool as unknown as W07WebhookPostgresPool, client, query }
}

describe('W07 merchant onboarding PostgreSQL transaction', () => {
  it('creates a pending merchant and W08-verified creator association atomically', async () => {
    const db = mockPool()
    const result = await createMerchantOnboardingPostgres(db.pool, command)
    expect(result).toMatchObject({ merchantStatus: 'PENDING', associationStatus: 'PENDING_REVIEW', version: 1, replayed: false })
    expect(result.merchantId).toMatch(/^mrc_[A-Za-z0-9]{26}$/)
    expect(result.associationId).toMatch(/^cma_[A-Za-z0-9]{26}$/)
    expect(db.query.mock.calls.map(([sql]) => sql.trim().split(/\s+/)[0])).toEqual(['BEGIN', 'SELECT', 'SELECT', 'INSERT', 'INSERT', 'COMMIT'])
    expect(db.query.mock.calls.some(([sql]) => String(sql).includes("'PENDING'"))).toBe(true)
    expect(db.client.release).toHaveBeenCalledTimes(1)
  })

  it('replays the same idempotency key and exact semantic request without inserting again', async () => {
    const first = mockPool()
    const created = await createMerchantOnboardingPostgres(first.pool, command)
    const replayDb = mockPool([{
      association_id: created.associationId, creator_id: command.creatorId,
      requested_by_user_id: command.requestedByUserId, association_status: 'PENDING_REVIEW',
      association_version: 1, merchant_id: created.merchantId, merchant_type: 'INDIVIDUAL',
      display_name: 'Creator Studio', identity_ref: 'kyc-case:opaque-123', merchant_status: 'PENDING',
    }])
    const replay = await createMerchantOnboardingPostgres(replayDb.pool, command)
    expect(replay).toMatchObject({ ...created, replayed: true })
    expect(replayDb.query.mock.calls.some(([sql]) => String(sql).startsWith('INSERT'))).toBe(false)
  })

  it('rejects idempotency-key reuse with different merchant terms', async () => {
    const first = mockPool()
    const created = await createMerchantOnboardingPostgres(first.pool, command)
    const replayDb = mockPool([{
      association_id: created.associationId, creator_id: command.creatorId,
      requested_by_user_id: command.requestedByUserId, association_status: 'PENDING_REVIEW',
      association_version: 1, merchant_id: created.merchantId, merchant_type: 'INDIVIDUAL',
      display_name: 'Different Name', identity_ref: 'kyc-case:opaque-123', merchant_status: 'PENDING',
    }])
    await expect(createMerchantOnboardingPostgres(replayDb.pool, command)).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    expect(replayDb.query.mock.calls.some(([sql]) => String(sql) === 'ROLLBACK')).toBe(true)
  })

  it('rejects malformed creator identity and extra client fields before opening a transaction', async () => {
    const db = mockPool()
    await expect(createMerchantOnboardingPostgres(db.pool, { ...command, creatorId: '' })).rejects.toBeInstanceOf(MerchantOnboardingError)
    await expect(createMerchantOnboardingPostgres(db.pool, { ...command, input: { ...command.input, status: 'ACTIVE' } }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(db.pool.connect).not.toHaveBeenCalled()
  })
})
