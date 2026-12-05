import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  CouponReservationError,
  previewCouponReservation,
  expireUnattachedCouponReservation,
  releaseCouponReservationAfterFinanceTerminal,
  withActiveCouponReservationLock,
} from './coupon-reservations-postgres.js'

const reservationRow = (overrides: Record<string, unknown> = {}) => ({
  reservation_id: 'cpr_rehearsal',
  coupon_id: 'coupon_rehearsal',
  coupon_version: 1,
  issuer_type: 'CREATOR' as const,
  issuer_id: 'creator_rehearsal',
  discount_method: 'FIXED_AMOUNT' as const,
  discount_value: 200,
  refund_policy: 'NO_RESTORE' as const,
  buyer_id: 'buyer_rehearsal',
  product_type: 'MEMBERSHIP_PLAN' as const,
  item_ref: 'plan_rehearsal',
  item_version: '1',
  market_code: 'US-CA',
  currency: 'USD',
  subtotal_minor: 2000,
  discount_minor: 200,
  state: 'ORDER_ATTACHED' as const,
  order_id: 'ord_rehearsal',
  expires_at: '2026-12-06T00:15:00.000Z',
  version: 1,
  ...overrides,
})

function makePool(handler: (sql: string, values?: unknown[]) => Promise<{
  rows?: Record<string, unknown>[]
  rowCount?: number | null
}> | {
  rows?: Record<string, unknown>[]
  rowCount?: number | null
}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const query = vi.fn(async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values })
    const result = await handler(sql, values)
    return { rows: result.rows ?? [], rowCount: result.rowCount ?? null }
  })
  const client = { query, release: vi.fn() }
  const pool = {
    query,
    connect: vi.fn(async () => client),
  } as unknown as W07WebhookPostgresPool
  return { pool, calls, query, client }
}

describe('Phase 5B coupon reservation transaction safety', () => {
  it('previews an authoritative published coupon without mutating capacity', async () => {
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_versions v INNER JOIN coupon_definitions d')) {
        return { rows: [{
          coupon_id: 'cpc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          issuer_type: 'CREATOR',
          issuer_id: 'creator_rehearsal',
          current_version: 2,
          status: 'PUBLISHED',
          coupon_version: 2,
          creator_id: 'creator_rehearsal',
          product_type: 'MEMBERSHIP_PLAN',
          scope_ref: 'plan_rehearsal',
          currency: 'USD',
          discount_method: 'FIXED_AMOUNT',
          fixed_amount_minor: 200,
          percentage_basis_points: null,
          minimum_subtotal_minor: 500,
          maximum_redemptions: 100,
          per_buyer_limit: 1,
          eligible_buyer_rules_json: {},
          refund_policy: 'NO_RESTORE',
          starts_at: '2026-12-01T00:00:00.000Z',
          ends_at: '2027-01-01T00:00:00.000Z',
        }] }
      }
      return { rows: [], rowCount: 0 }
    })
    const quote = await previewCouponReservation(db.pool, {
      couponCode: 'LR' + 'A'.repeat(48),
      buyerId: 'buyer_rehearsal',
      creatorId: 'creator_rehearsal',
      productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_rehearsal',
      currency: 'USD',
      subtotalMinor: 2000,
      marketCode: 'US-CA',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })
    expect(quote).toMatchObject({
      couponId: 'cpc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      couponVersion: 2,
      issuerType: 'CREATOR',
      productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_rehearsal',
      currency: 'USD',
      discountMethod: 'FIXED_AMOUNT',
      discountValue: 200,
      subtotalMinor: 2000,
      discountMinor: 200,
      marketCode: 'US-CA',
    })
    expect(db.calls.some((call) => call.sql === 'BEGIN' || /INSERT INTO|UPDATE /.test(call.sql))).toBe(false)
  })

  it('fails closed when the published coupon quote does not match product scope', async () => {
    const db = makePool(async (sql) => sql.includes('FROM coupon_versions v INNER JOIN coupon_definitions d')
      ? { rows: [{
          coupon_id: 'cpc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          issuer_type: 'CREATOR', issuer_id: 'creator_rehearsal', current_version: 2, status: 'PUBLISHED',
          coupon_version: 2, creator_id: 'creator_rehearsal', product_type: 'MEMBERSHIP_PLAN',
          scope_ref: 'different_plan', currency: 'USD', discount_method: 'FIXED_AMOUNT',
          fixed_amount_minor: 200, percentage_basis_points: null, minimum_subtotal_minor: 500,
          maximum_redemptions: 100, per_buyer_limit: 1, eligible_buyer_rules_json: {},
          refund_policy: 'NO_RESTORE', starts_at: '2026-12-01T00:00:00.000Z', ends_at: '2027-01-01T00:00:00.000Z',
        }] }
      : { rows: [], rowCount: 0 })
    await expect(previewCouponReservation(db.pool, {
      couponCode: 'LR' + 'A'.repeat(48),
      buyerId: 'buyer_rehearsal',
      creatorId: 'creator_rehearsal',
      productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_rehearsal',
      currency: 'USD',
      subtotalMinor: 2000,
      marketCode: 'US-CA',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })).rejects.toMatchObject({ code: 'COUPON_NOT_AVAILABLE' })
    expect(db.calls.some((call) => /INSERT INTO|UPDATE /.test(call.sql))).toBe(false)
  })

  it('holds the D1-01 reservation lock across payment-attempt creation', async () => {
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow()] }
      }
      return { rows: [], rowCount: 1 }
    })
    const work = vi.fn(async (expired: boolean) => ({ created: true, expired }))
    const result = await withActiveCouponReservationLock(
      db.pool, 'cpr_rehearsal', 'ord_rehearsal', work, new Date('2026-12-06T00:00:00.000Z'),
    )
    expect(result).toEqual({ created: true, expired: false })
    expect(work).toHaveBeenCalledOnce()
    expect(db.calls[0]?.sql).toBe('BEGIN')
    expect(db.calls.at(-1)?.sql).toBe('COMMIT')
    expect(db.client.release).toHaveBeenCalledOnce()
  })

  it('does not create a new payment attempt after a reservation expires', async () => {
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow({ expires_at: '2026-12-05T23:59:00.000Z' })] }
      }
      return { rows: [], rowCount: 1 }
    })
    const work = vi.fn(async () => ({ created: true }))
    await expect(withActiveCouponReservationLock(
      db.pool, 'cpr_rehearsal', 'ord_rehearsal', work, new Date('2026-12-06T00:00:00.000Z'),
    )).rejects.toMatchObject({ code: 'INVALID_STATE' })
    expect(work).not.toHaveBeenCalled()
  })

  it('allows only an exact replay after reservation expiry', async () => {
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow({ expires_at: '2026-12-05T23:59:00.000Z' })] }
      }
      return { rows: [], rowCount: 1 }
    })
    const result = await withActiveCouponReservationLock(
      db.pool, 'cpr_rehearsal', 'ord_rehearsal',
      async (expired) => ({ replayed: expired }),
      new Date('2026-12-06T00:00:00.000Z'),
      (value) => value.replayed,
    )
    expect(result).toEqual({ replayed: true })
  })

  it('releases an expired unbound hold only after the W06 EXPIRED receipt', async () => {
    const released = reservationRow({
      state: 'RELEASED',
      order_id: null,
      expires_at: '2026-12-05T23:59:00.000Z',
      version: 2,
    })
    const membership = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow({ state: 'RESERVED', order_id: null, expires_at: '2026-12-05T23:59:00.000Z' })] }
      }
      if (sql.includes('UPDATE coupon_reservations')) return { rows: [released], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    })
    const result = await expireUnattachedCouponReservation(membership.pool, {
      reservationId: 'cpr_rehearsal',
      actorId: 'W07_SYSTEM',
      requestId: 'req_coupon_expiry',
      correlationId: 'corr_coupon_expiry',
      w06AuditEventId: 'w06_evt_coupon_expiry',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })
    expect(result.state).toBe('RELEASED')
    expect(membership.calls.some((call) => call.sql.includes('UPDATE coupon_capacity_counters'))).toBe(true)
    expect(membership.calls.some((call) => call.sql.includes('INSERT INTO coupon_operation_receipts') &&
      call.values?.[4] === 'EXPIRED')).toBe(true)
  })

  it('does not release capacity while any finance payment remains unknown or nonterminal', async () => {
    const membership = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow()] }
      }
      return { rows: [], rowCount: 1 }
    })
    const finance = {
      query: vi.fn(async () => ({
        rows: [{
          customer_id: 'buyer_rehearsal',
          order_status: 'PENDING_PAYMENT',
          payment_count: 1,
          all_terminal_unpaid: false,
        }],
        rowCount: 1,
      })),
    } as unknown as W07WebhookPostgresPool
    const result = await releaseCouponReservationAfterFinanceTerminal(membership.pool, finance, {
      reservationId: 'cpr_rehearsal',
      orderId: 'ord_rehearsal',
      actorId: 'system_reconciler',
      requestId: 'req_rehearsal',
      correlationId: 'corr_rehearsal',
      w06AuditEventId: 'w06_evt_rehearsal',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })
    expect(result).toBeNull()
    expect(membership.calls.some((call) => call.sql.includes('UPDATE coupon_capacity_counters'))).toBe(false)
  })

  it('releases capacity only after D1-04 proves all payment attempts terminal unpaid', async () => {
    const released = reservationRow({
      state: 'RELEASED',
      expires_at: '2026-12-06T00:15:00.000Z',
      version: 2,
    })
    const membership = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow()] }
      }
      if (sql.includes('UPDATE coupon_reservations')) return { rows: [released], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    })
    const finance = {
      query: vi.fn(async () => ({
        rows: [{
          customer_id: 'buyer_rehearsal',
          order_status: 'PENDING_PAYMENT',
          payment_count: 2,
          all_terminal_unpaid: true,
        }],
        rowCount: 1,
      })),
    } as unknown as W07WebhookPostgresPool
    const result = await releaseCouponReservationAfterFinanceTerminal(membership.pool, finance, {
      reservationId: 'cpr_rehearsal',
      orderId: 'ord_rehearsal',
      actorId: 'system_reconciler',
      requestId: 'req_rehearsal',
      correlationId: 'corr_rehearsal',
      w06AuditEventId: 'w06_evt_rehearsal',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })
    expect(result?.state).toBe('RELEASED')
    expect(membership.calls.some((call) => call.sql.includes('UPDATE coupon_capacity_counters'))).toBe(true)
    expect(membership.calls.some((call) => call.sql.includes('INSERT INTO coupon_operation_receipts'))).toBe(true)
  })

  it('rejects invalid reservation states before touching finance authority', async () => {
    const membership = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE')) {
        return { rows: [reservationRow({ state: 'REDEEMED' })] }
      }
      return { rows: [], rowCount: 1 }
    })
    const finance = { query: vi.fn() } as unknown as W07WebhookPostgresPool
    await expect(releaseCouponReservationAfterFinanceTerminal(membership.pool, finance, {
      reservationId: 'cpr_rehearsal',
      orderId: 'ord_rehearsal',
      actorId: 'system_reconciler',
      requestId: 'req_rehearsal',
      correlationId: 'corr_rehearsal',
      w06AuditEventId: 'w06_evt_rehearsal',
    })).rejects.toBeInstanceOf(CouponReservationError)
    expect(finance.query).not.toHaveBeenCalled()
  })
})
