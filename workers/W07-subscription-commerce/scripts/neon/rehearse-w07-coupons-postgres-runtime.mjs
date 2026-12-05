import assert from 'node:assert/strict'
import { Pool } from 'pg'
import { digestCouponCode } from '../../src/coupon-code.ts'
import {
  attachCouponReservationOrder,
  commitCouponRedemption,
  CouponReservationError,
  releaseCouponReservationAfterFinanceTerminal,
  reserveCouponCapacity,
} from '../../src/coupon-reservations-postgres.ts'

const connectionString = process.env.W07_COUPON_POSTGRES_DATABASE_URL
if (!connectionString) throw new Error('W07_COUPON_POSTGRES_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost'].includes(target.hostname) ||
    target.port !== '5432' || target.pathname !== '/luckread_schema') {
  throw new Error('W07 coupon rehearsal is restricted to disposable local luckread_schema')
}

const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000 })
const now = new Date('2026-12-06T00:00:00.000Z')
const suffix = crypto.randomUUID().replaceAll('-', '')
const couponId = 'coupon_rehearsal_' + suffix
const creatorId = 'creator_rehearsal_' + suffix
const itemRef = 'plan_rehearsal_' + suffix
const code = 'LR' + 'C7'.repeat(24)
const codeDigest = await digestCouponCode(code)
const baseInput = (buyerId, idempotencyKey, w06AuditEventId) => ({
  couponCode: code,
  buyerId,
  creatorId,
  productType: 'MEMBERSHIP_PLAN',
  itemRef,
  itemVersion: '1',
  marketCode: 'US-CA',
  currency: 'USD',
  subtotalMinor: 2000,
  idempotencyKey,
  requestId: 'req_' + suffix + '_' + idempotencyKey,
  correlationId: 'corr_' + suffix + '_' + idempotencyKey,
  w06AuditEventId,
  now,
})

try {
  const identity = await pool.query(
    "SELECT current_database() AS db, current_setting('server_version_num')::integer AS version_num",
  )
  assert.equal(identity.rows[0].db, 'luckread_schema')
  assert.equal(Math.floor(Number(identity.rows[0].version_num) / 10000), 18)

  await pool.query(
    'INSERT INTO coupon_definitions ' +
    '(coupon_id, code_digest, issuer_type, issuer_id, current_version, status, version, created_by, created_at, updated_at) ' +
    "VALUES ($1, $2, 'CREATOR', $3, 1, 'PUBLISHED', 1, $3, $4, $4)",
    [couponId, codeDigest, creatorId, now.toISOString()],
  )
  await pool.query(
    'INSERT INTO coupon_versions ' +
    '(coupon_id, coupon_version, creator_id, product_type, scope_ref, currency, ' +
    'discount_method, fixed_amount_minor, percentage_basis_points, minimum_subtotal_minor, ' +
    'maximum_redemptions, per_buyer_limit, eligible_buyer_rules_json, refund_policy, starts_at, ends_at, created_by, created_at) ' +
    "VALUES ($1, 1, $2, 'MEMBERSHIP_PLAN', $3, 'USD', 'FIXED_AMOUNT', 200, NULL, 100, 1, 1, '{}'::jsonb, 'NO_RESTORE', $4, $5, $2, $4)",
    [couponId, creatorId, itemRef, now.toISOString(), new Date(now.getTime() + 7 * 86400000).toISOString()],
  )

  const firstInput = baseInput('buyer_a_' + suffix, 'idem_a_' + suffix, 'w06_reserve_a_' + suffix)
  const secondInput = baseInput('buyer_b_' + suffix, 'idem_b_' + suffix, 'w06_reserve_b_' + suffix)
  const concurrent = await Promise.allSettled([
    reserveCouponCapacity(pool, firstInput),
    reserveCouponCapacity(pool, secondInput),
  ])
  const succeeded = concurrent.filter((result) => result.status === 'fulfilled')
  const failed = concurrent.filter((result) => result.status === 'rejected')
  assert.equal(succeeded.length, 1, 'exactly one buyer must reserve the final redemption')
  assert.equal(failed.length, 1, 'the concurrent losing buyer must be denied')
  const failure = failed[0]
  assert.equal(failure.status, 'rejected')
  assert.ok(failure.reason instanceof CouponReservationError)
  assert.equal(failure.reason.code, 'COUPON_NOT_AVAILABLE')
  const winnerInput = concurrent[0].status === 'fulfilled' ? firstInput : secondInput
  const winner = succeeded[0].status === 'fulfilled' ? succeeded[0].value : null
  assert.ok(winner)
  assert.equal(winner.state, 'RESERVED')

  const replay = await reserveCouponCapacity(pool, {
    ...winnerInput,
    w06AuditEventId: 'w06_replay_' + suffix,
  })
  assert.equal(replay.reservationId, winner.reservationId)
  assert.equal(replay.replayed, true)

  await assert.rejects(
    reserveCouponCapacity(pool, {
      ...winnerInput,
      subtotalMinor: 2100,
      w06AuditEventId: 'w06_conflict_' + suffix,
    }),
    (error) => error instanceof CouponReservationError && error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT',
  )

  const attached = await attachCouponReservationOrder(pool, {
    reservationId: winner.reservationId,
    orderId: 'ord_release_' + suffix,
    actorId: winner.buyerId,
    requestId: 'req_attach_' + suffix,
    correlationId: 'corr_attach_' + suffix,
    w06AuditEventId: 'w06_attach_' + suffix,
    now,
  })
  assert.equal(attached.state, 'ORDER_ATTACHED')

  const financeTerminal = {
    async query() {
      return {
        rows: [{
          customer_id: winner.buyerId,
          order_status: 'PENDING_PAYMENT',
          payment_count: 2,
          all_terminal_unpaid: true,
        }],
        rowCount: 1,
      }
    },
  }
  const released = await releaseCouponReservationAfterFinanceTerminal(pool, financeTerminal, {
    reservationId: winner.reservationId,
    orderId: 'ord_release_' + suffix,
    actorId: 'system_reconciler',
    requestId: 'req_release_' + suffix,
    correlationId: 'corr_release_' + suffix,
    w06AuditEventId: 'w06_release_' + suffix,
    now,
  })
  assert.equal(released?.state, 'RELEASED')

  const secondBuyer = 'buyer_c_' + suffix
  const secondReservation = await reserveCouponCapacity(
    pool,
    baseInput(secondBuyer, 'idem_c_' + suffix, 'w06_reserve_c_' + suffix),
  )
  const secondAttached = await attachCouponReservationOrder(pool, {
    reservationId: secondReservation.reservationId,
    orderId: 'ord_paid_' + suffix,
    actorId: secondBuyer,
    requestId: 'req_attach_paid_' + suffix,
    correlationId: 'corr_attach_paid_' + suffix,
    w06AuditEventId: 'w06_attach_paid_' + suffix,
    now,
  })
  assert.equal(secondAttached.state, 'ORDER_ATTACHED')
  const redeemed = await commitCouponRedemption(pool, {
    reservationId: secondReservation.reservationId,
    orderId: 'ord_paid_' + suffix,
    actorId: 'system_payment_webhook',
    requestId: 'req_redeem_' + suffix,
    correlationId: 'corr_redeem_' + suffix,
    w06AuditEventId: 'w06_redeem_' + suffix,
    now,
  })
  assert.equal(redeemed.state, 'REDEEMED')

  const counters = await pool.query(
    'SELECT reserved_count, redeemed_count FROM coupon_capacity_counters WHERE coupon_id = $1 AND coupon_version = 1',
    [couponId],
  )
  assert.equal(Number(counters.rows[0].reserved_count), 0)
  assert.equal(Number(counters.rows[0].redeemed_count), 1)

  const receiptRows = await pool.query(
    'SELECT COUNT(*)::integer AS count FROM coupon_operation_receipts WHERE coupon_id = $1',
    [couponId],
  )
  assert.equal(Number(receiptRows.rows[0].count), 6)
  const storedCode = await pool.query(
    'SELECT COUNT(*)::integer AS count FROM coupon_definitions WHERE coupon_id = $1 AND code_digest = $2',
    [couponId, codeDigest],
  )
  assert.equal(Number(storedCode.rows[0].count), 1)

  console.log(JSON.stringify({
    status: 'W07_COUPON_POSTGRES18_RUNTIME_REHEARSAL_PASS',
    concurrentFinalSlot: 'exactly-one-winner',
    idempotentReplay: true,
    changedPayloadConflict: true,
    financeTerminalRelease: true,
    signedPaymentRedemptionTransition: true,
    rawCouponCodePersisted: false,
    operationReceipts: Number(receiptRows.rows[0].count),
  }, null, 2))
} finally {
  await pool.end()
}
