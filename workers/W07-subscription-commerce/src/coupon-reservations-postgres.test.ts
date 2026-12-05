import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  CouponReservationError,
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
