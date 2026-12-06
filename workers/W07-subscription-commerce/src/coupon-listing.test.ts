import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { listCreatorCouponDefinitions } from './coupon-management-postgres.js'
import { CouponReservationError } from './coupon-reservations-postgres.js'

const row = (id: string, owner = 'creator_a') => ({
  coupon_id: id, issuer_type: 'CREATOR' as const, issuer_id: owner, current_version: 1,
  status: 'PUBLISHED' as const, version: '1', code_digest: 'd'.repeat(64),
  coupon_version: 1, creator_id: owner, product_type: 'MEMBERSHIP_PLAN' as const,
  scope_ref: 'plan_' + 'a'.repeat(64), currency: 'USD', discount_method: 'PERCENT_BPS' as const,
  fixed_amount_minor: null, percentage_basis_points: 1500, minimum_subtotal_minor: '100',
  maximum_redemptions: '20', per_buyer_limit: 1, refund_policy: 'NO_RESTORE' as const,
  starts_at: '2026-12-01T00:00:00.000Z', ends_at: '2026-12-31T00:00:00.000Z',
})
function poolFor(rows: Record<string, unknown>[]) {
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    expect(sql).toContain('d.issuer_type=$1 AND d.issuer_id=$2')
    expect(values?.[0]).toBe('CREATOR')
    expect(values?.[1]).toBe('creator_a')
    return { rows, rowCount: rows.length }
  })
  const client = { query, release: vi.fn() }
  return { pool: { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool, query }
}
describe('creator coupon collection listing', () => {
  it('returns a bounded owner-filtered page and opaque continuation cursor without code material', async () => {
    const db = poolFor([row('cpc_' + 'f'.repeat(32)), row('cpc_' + 'e'.repeat(32)), row('cpc_' + 'd'.repeat(32))])
    const result = await listCreatorCouponDefinitions(db.pool, 'creator_a', 2)
    expect(result.items).toHaveLength(2)
    expect(result.nextCursor).toBeTruthy()
    expect(result.items[0]?.codeAvailableOnce).toBe(false)
    expect(JSON.stringify(result)).not.toContain('code_digest')
    expect(JSON.stringify(result)).not.toContain('d'.repeat(64))
    expect(db.query).toHaveBeenCalledOnce()
  })
  it('rejects invalid limits and cursors before database access', async () => {
    const db = poolFor([])
    await expect(listCreatorCouponDefinitions(db.pool, 'creator_a', 51)).rejects.toBeInstanceOf(CouponReservationError)
    await expect(listCreatorCouponDefinitions(db.pool, 'creator_a', 20, 'invalid')).rejects.toBeInstanceOf(CouponReservationError)
    expect(db.query).not.toHaveBeenCalled()
  })
})
