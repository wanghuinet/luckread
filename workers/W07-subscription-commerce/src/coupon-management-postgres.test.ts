import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  createCouponDefinition,
  listOwnCouponDefinitions,
  publishCouponDefinition,
  type CouponDefinitionInput,
} from './coupon-management-postgres.js'
import { CouponReservationError } from './coupon-reservations-postgres.js'

const input: CouponDefinitionInput = {
  issuerType: 'CREATOR',
  issuerId: 'creator_rehearsal',
  creatorId: 'creator_rehearsal',
  productType: 'MEMBERSHIP_PLAN',
  scopeRef: 'plan_' + 'a'.repeat(64),
  currency: 'USD',
  discount: { method: 'PERCENT_BPS', basisPoints: 1500 },
  minimumSubtotalMinor: 100,
  maximumRedemptions: 100,
  perBuyerLimit: 1,
  eligibleBuyerRules: {},
  refundPolicy: 'NO_RESTORE',
  startsAt: '2026-12-06T00:00:00.000Z',
  endsAt: '2026-12-13T00:00:00.000Z',
}

const definitionRow = (couponId: string, overrides: Record<string, unknown> = {}) => ({
  coupon_id: couponId,
  issuer_type: 'CREATOR' as const,
  issuer_id: 'creator_rehearsal',
  current_version: 1,
  status: 'DRAFT' as const,
  version: '1',
  code_digest: 'a'.repeat(64),
  coupon_version: 1,
  creator_id: 'creator_rehearsal',
  product_type: 'MEMBERSHIP_PLAN' as const,
  scope_ref: input.scopeRef,
  currency: 'USD',
  discount_method: 'PERCENT_BPS' as const,
  fixed_amount_minor: null,
  percentage_basis_points: 1500,
  minimum_subtotal_minor: '100',
  maximum_redemptions: '100',
  per_buyer_limit: 1,
  refund_policy: 'NO_RESTORE' as const,
  starts_at: input.startsAt,
  ends_at: input.endsAt,
  ...overrides,
})

function makePool(handler: (sql: string, values?: unknown[]) => {
  rows?: Record<string, unknown>[]
  rowCount?: number | null
}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values })
    const result = handler(sql, values)
    return { rows: result.rows ?? [], rowCount: result.rowCount ?? null }
  })
  const client = { query, release: vi.fn() }
  const pool = { query, connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
  return { pool, calls, query, client }
}

const audit = {
  actorId: 'creator_rehearsal',
  requestId: 'req_coupon_create',
  correlationId: 'corr_coupon_create',
  w06AuditEventId: 'w06_coupon_create_event',
  now: new Date('2026-12-06T00:00:00.000Z'),
}

describe('Phase 5B coupon definition management', () => {
  it('lists only the requested creator coupons without exposing code material', async () => {
    const id = 'cpc_' + '9'.repeat(32)
    const db = makePool((sql, values) => {
      if (sql.includes('FROM coupon_definitions d JOIN coupon_versions')) {
        expect(sql).toContain("d.issuer_type='CREATOR' AND d.issuer_id=$1")
        expect(sql).toContain('LIMIT $2')
        expect(values).toEqual(['creator_rehearsal', 20])
        return { rows: [definitionRow(id)] }
      }
      return { rowCount: 1 }
    })
    const result = await listOwnCouponDefinitions(db.pool, 'creator_rehearsal', 20)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      couponId: id,
      issuerId: 'creator_rehearsal',
      code: null,
      codeAvailableOnce: false,
      status: 'DRAFT',
    })
    expect(JSON.stringify(result)).not.toMatch(/LR[A-F0-9]{48}/)
  })

  it('rejects an unbounded coupon list limit before opening a database connection', async () => {
    const db = makePool(() => ({ rows: [], rowCount: 1 }))
    await expect(listOwnCouponDefinitions(db.pool, 'creator_rehearsal', 500))
      .rejects.toBeInstanceOf(CouponReservationError)
    expect(db.client.release).not.toHaveBeenCalled()
  })

  it('creates a draft with a one-time high-entropy code and stores only its digest', async () => {
    let couponId = ''
    const db = makePool((sql, values) => {
      if (sql.includes('FROM coupon_operation_receipts WHERE w06_audit_event_id')) {
        return { rows: [] }
      }
      if (sql.includes('INSERT INTO coupon_definitions')) {
        couponId = String(values?.[0])
        expect(values?.[1]).toMatch(/^[a-f0-9]{64}$/)
        return { rowCount: 1 }
      }
      if (sql.includes('FROM coupon_definitions d JOIN coupon_versions')) {
        return { rows: [definitionRow(couponId)] }
      }
      return { rowCount: 1 }
    })
    const result = await createCouponDefinition(db.pool, 'cpc_' + 'b'.repeat(32), input, audit)
    expect(result.status).toBe('DRAFT')
    expect(result.version).toBe(1)
    expect(result.definitionVersion).toBe(1)
    expect(result.code).toMatch(/^LR[A-F0-9]{48}$/)
    expect(result.codeAvailableOnce).toBe(true)
    expect(result.replayed).toBe(false)
    expect(JSON.stringify(db.calls)).not.toContain(result.code)
    expect(db.calls.some((call) => call.sql.includes('INSERT INTO coupon_operation_receipts'))).toBe(true)
    expect(db.client.release).toHaveBeenCalledOnce()
  })

  it('replays an existing create audit receipt without exposing the code again', async () => {
    const db = makePool((sql) => {
      if (sql.includes('FROM coupon_operation_receipts WHERE w06_audit_event_id')) {
        return { rows: [{ coupon_id: 'cpc_' + 'c'.repeat(32), coupon_version: 1, operation: 'CREATED' }] }
      }
      if (sql.includes('FROM coupon_definitions d JOIN coupon_versions')) {
        return { rows: [definitionRow('cpc_' + 'c'.repeat(32))] }
      }
      return { rowCount: 1 }
    })
    const result = await createCouponDefinition(db.pool, 'cpc_' + 'c'.repeat(32), input, audit)
    expect(result.couponId).toBe('cpc_' + 'c'.repeat(32))
    expect(result.code).toBeNull()
    expect(result.codeAvailableOnce).toBe(false)
    expect(result.replayed).toBe(true)
  })

  it('publishes only through a version-checked status transition and W06 receipt', async () => {
    const db = makePool((sql) => {
      if (sql.includes('FROM coupon_definitions d JOIN coupon_versions')) {
        return { rows: [definitionRow('cpc_existing')] }
      }
      if (sql.includes('UPDATE coupon_definitions SET status')) {
        return { rows: [definitionRow('cpc_existing', { status: 'PUBLISHED', version: '2' })], rowCount: 1 }
      }
      return { rowCount: 1 }
    })
    const result = await publishCouponDefinition(db.pool, 'cpc_existing', 1, {
      ...audit,
      w06AuditEventId: 'w06_coupon_publish_event',
    })
    expect(result.status).toBe('PUBLISHED')
    expect(result.definitionVersion).toBe(2)
    expect(result.version).toBe(1)
    expect(db.calls.some((call) => call.sql.includes('INSERT INTO coupon_operation_receipts'))).toBe(true)
  })

  it('rejects invalid percentage, currency and unsupported eligibility rules before database access', async () => {
    const db = makePool(() => ({ rows: [], rowCount: 1 }))
    await expect(createCouponDefinition(db.pool, 'cpc_' + 'd'.repeat(32), {
      ...input,
      discount: { method: 'PERCENT_BPS', basisPoints: 10_000 },
    }, audit)).rejects.toBeInstanceOf(CouponReservationError)
    await expect(createCouponDefinition(db.pool, 'cpc_' + 'e'.repeat(32), {
      ...input,
      currency: 'usd',
    }, audit)).rejects.toBeInstanceOf(CouponReservationError)
    await expect(createCouponDefinition(db.pool, 'cpc_' + 'f'.repeat(32), {
      ...input,
      eligibleBuyerRules: { allowList: ['buyer'] } as never,
    }, audit)).rejects.toBeInstanceOf(CouponReservationError)
    await expect(createCouponDefinition(db.pool, 'cpc_' + '1'.repeat(32), {
      ...input,
      discount: null as never,
    }, audit)).rejects.toBeInstanceOf(CouponReservationError)
    expect(db.client.release).not.toHaveBeenCalled()
  })

  it('requires explicit platform authorization for platform-issued coupons', async () => {
    const db = makePool(() => ({ rows: [], rowCount: 1 }))
    await expect(createCouponDefinition(db.pool, 'cpc_' + '2'.repeat(32), {
      ...input,
      issuerType: 'PLATFORM',
      issuerId: 'luckread_platform',
      creatorId: null,
    }, audit, false)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(db.client.release).not.toHaveBeenCalled()
  })
})
