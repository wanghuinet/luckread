import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  CouponReservationError,
  previewCouponReservation,
  reserveCouponCapacity,
  attachCouponReservationOrder,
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

const publishedCouponRow = (overrides: Record<string, unknown> = {}) => ({
  coupon_id: 'cpc_' + 'a'.repeat(32),
  issuer_type: 'CREATOR' as const,
  issuer_id: 'creator_rehearsal',
  current_version: 2,
  status: 'PUBLISHED',
  coupon_version: 2,
  creator_id: 'creator_rehearsal',
  product_type: 'MEMBERSHIP_PLAN' as const,
  scope_ref: 'plan_rehearsal',
  currency: 'USD',
  discount_method: 'FIXED_AMOUNT' as const,
  fixed_amount_minor: 200,
  percentage_basis_points: null,
  minimum_subtotal_minor: 500,
  maximum_redemptions: 10,
  per_buyer_limit: 2,
  eligible_buyer_rules_json: {},
  refund_policy: 'NO_RESTORE' as const,
  starts_at: '2026-12-01T00:00:00.000Z',
  ends_at: '2027-01-01T00:00:00.000Z',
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

  it('creates one capacity reservation and returns the same reservation on exact buyer-scoped idempotent replay', async () => {
    let insertedReservation: Record<string, unknown> | null = null
    let requestFingerprint = ''
    const db = makePool(async (sql, values = []) => {
      if (sql.includes('FROM coupon_reservations WHERE buyer_id = $1')) {
        return { rows: insertedReservation ? [insertedReservation] : [] }
      }
      if (sql.includes('SELECT request_fingerprint FROM coupon_reservations')) {
        return { rows: [{ request_fingerprint: requestFingerprint }] }
      }
      if (sql.includes('FROM coupon_versions v INNER JOIN coupon_definitions d')) {
        return { rows: [publishedCouponRow()] }
      }
      if (sql.includes('FROM coupon_capacity_counters')) {
        return { rows: [{ reserved_count: 0, redeemed_count: 0, version: 1 }] }
      }
      if (sql.includes('FROM coupon_buyer_counters')) {
        return { rows: [{ reserved_count: 0, redeemed_count: 0, version: 1 }] }
      }
      if (sql.includes('INSERT INTO coupon_reservations')) {
        requestFingerprint = String(values[10])
        insertedReservation = reservationRow({
          reservation_id: String(values[0]),
          coupon_id: String(values[1]),
          coupon_version: Number(values[2]),
          issuer_type: values[3],
          issuer_id: values[4],
          discount_method: values[5],
          discount_value: values[6],
          refund_policy: values[7],
          buyer_id: values[8],
          product_type: values[11],
          item_ref: values[12],
          item_version: values[13],
          market_code: values[14],
          currency: values[15],
          subtotal_minor: values[16],
          discount_minor: values[17],
          state: 'RESERVED',
          order_id: null,
          expires_at: values[18],
          version: 1,
        })
        return { rows: [insertedReservation], rowCount: 1 }
      }
      return { rows: [], rowCount: 1 }
    })
    const input = {
      couponCode: 'LR' + 'A'.repeat(48),
      reservationId: 'cpr_exact_replay_01',
      buyerId: 'buyer_rehearsal',
      creatorId: 'creator_rehearsal',
      productType: 'MEMBERSHIP_PLAN' as const,
      itemRef: 'plan_rehearsal',
      itemVersion: '1',
      marketCode: 'US-CA',
      currency: 'USD',
      subtotalMinor: 2000,
      idempotencyKey: 'coupon_reservation_exact_replay_01',
      requestId: 'req_coupon_reservation_01',
      correlationId: 'corr_coupon_reservation_01',
      w06AuditEventId: 'evt_coupon_reserved_replay_01',
      now: new Date('2026-12-06T00:00:00.000Z'),
    }
    const first = await reserveCouponCapacity(db.pool, input)
    const replay = await reserveCouponCapacity(db.pool, input)

    expect(first).toMatchObject({
      reservationId: 'cpr_exact_replay_01',
      couponId: 'cpc_' + 'a'.repeat(32),
      couponVersion: 2,
      discountMinor: 200,
      state: 'RESERVED',
      replayed: false,
    })
    expect(replay).toMatchObject({ reservationId: first.reservationId, state: 'RESERVED', replayed: true })
    expect(db.calls.filter((call) => call.sql.includes('INSERT INTO coupon_reservations'))).toHaveLength(1)
    expect(db.calls.filter((call) => call.sql.includes('UPDATE coupon_capacity_counters'))).toHaveLength(1)
    expect(db.calls.filter((call) => call.sql === 'BEGIN')).toHaveLength(2)
    expect(db.calls.filter((call) => call.sql === 'COMMIT')).toHaveLength(2)
  })

  it('rejects a fully reserved coupon before incrementing capacity or creating a reservation', async () => {
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations WHERE buyer_id = $1')) return { rows: [] }
      if (sql.includes('FROM coupon_versions v INNER JOIN coupon_definitions d')) {
        return { rows: [publishedCouponRow({ maximum_redemptions: 1 })] }
      }
      if (sql.includes('FROM coupon_capacity_counters')) {
        return { rows: [{ reserved_count: 1, redeemed_count: 0, version: 2 }] }
      }
      if (sql.includes('FROM coupon_buyer_counters')) {
        return { rows: [{ reserved_count: 0, redeemed_count: 0, version: 1 }] }
      }
      return { rows: [], rowCount: 1 }
    })
    await expect(reserveCouponCapacity(db.pool, {
      couponCode: 'LR' + 'B'.repeat(48),
      buyerId: 'buyer_rehearsal',
      creatorId: 'creator_rehearsal',
      productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_rehearsal',
      itemVersion: '1',
      marketCode: 'US-CA',
      currency: 'USD',
      subtotalMinor: 2000,
      idempotencyKey: 'coupon_capacity_limit_01',
      requestId: 'req_coupon_capacity_01',
      correlationId: 'corr_coupon_capacity_01',
      w06AuditEventId: 'evt_coupon_capacity_01',
      now: new Date('2026-12-06T00:00:00.000Z'),
    })).rejects.toMatchObject({ code: 'COUPON_NOT_AVAILABLE', status: 404 })
    expect(db.calls.some((call) => call.sql.includes('UPDATE coupon_capacity_counters'))).toBe(false)
    expect(db.calls.some((call) => call.sql.includes('INSERT INTO coupon_reservations'))).toBe(false)
    expect(db.calls.at(-1)?.sql).toBe('ROLLBACK')
  })

  it('attaches a reservation to one finance order and treats the same order attachment as an exact replay', async () => {
    let current = reservationRow({ state: 'RESERVED', order_id: null })
    const db = makePool(async (sql) => {
      if (sql.includes('FROM coupon_reservations WHERE reservation_id')) return { rows: [current] }
      if (sql.includes('UPDATE coupon_reservations SET state')) {
        current = reservationRow({ state: 'ORDER_ATTACHED', order_id: 'ord_coupon_attach_01', version: 2 })
        return { rows: [current], rowCount: 1 }
      }
      return { rows: [], rowCount: 1 }
    })
    const input = {
      reservationId: 'cpr_rehearsal',
      orderId: 'ord_coupon_attach_01',
      actorId: 'buyer_rehearsal',
      requestId: 'req_coupon_attach_01',
      correlationId: 'corr_coupon_attach_01',
      w06AuditEventId: 'evt_coupon_attach_01',
      now: new Date('2026-12-06T00:00:00.000Z'),
    }
    const attached = await attachCouponReservationOrder(db.pool, input)
    const replay = await attachCouponReservationOrder(db.pool, input)

    expect(attached).toMatchObject({ state: 'ORDER_ATTACHED', orderId: 'ord_coupon_attach_01', replayed: false })
    expect(replay).toMatchObject({ state: 'ORDER_ATTACHED', orderId: 'ord_coupon_attach_01', replayed: true })
    expect(db.calls.filter((call) => call.sql.includes('UPDATE coupon_reservations SET state'))).toHaveLength(1)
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
