import { sha256CanonicalJsonForIdempotency } from '../../W10-async/src/canonical-json-idempotency.js'
import { calculateCouponDiscount } from './coupon-pricing.js'
import { digestCouponCode } from './coupon-code.js'
import { SubscriptionRuntimeError, validateIdempotencyKey, validatePrincipal } from './subscription-runtime.js'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

export type CouponReservationState =
  | 'RESERVED'
  | 'ORDER_ATTACHED'
  | 'REDEEMED'
  | 'RELEASE_PENDING'
  | 'RELEASED'

export type CouponReservation = Readonly<{
  reservationId: string
  couponId: string
  couponVersion: number
  issuerType: 'CREATOR' | 'PLATFORM'
  issuerId: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
  refundPolicy: 'NO_RESTORE'
  buyerId: string
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  itemRef: string
  itemVersion: string
  marketCode: string
  currency: string
  subtotalMinor: number
  discountMinor: number
  state: CouponReservationState
  orderId: string | null
  expiresAt: string
  replayed: boolean
}>

type CouponRow = Record<string, unknown> & {
  coupon_id: string
  issuer_type: 'CREATOR' | 'PLATFORM'
  issuer_id: string
  current_version: number
  status: string
  coupon_version: number
  creator_id: string | null
  product_type: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  scope_ref: string
  currency: string
  discount_method: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  fixed_amount_minor: number | string | null
  percentage_basis_points: number | null
  minimum_subtotal_minor: number | string
  maximum_redemptions: number | string | null
  per_buyer_limit: number
  eligible_buyer_rules_json: unknown
  refund_policy: 'NO_RESTORE'
  starts_at: string
  ends_at: string
}

type ReservationRow = Record<string, unknown> & {
  reservation_id: string
  coupon_id: string
  coupon_version: number
  issuer_type: 'CREATOR' | 'PLATFORM'
  issuer_id: string
  discount_method: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discount_value: number | string
  refund_policy: 'NO_RESTORE'
  buyer_id: string
  product_type: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  item_ref: string
  item_version: string
  market_code: string
  currency: string
  subtotal_minor: number | string
  discount_minor: number | string
  state: CouponReservationState
  order_id: string | null
  expires_at: string
  version: number
}

export type ReserveCouponInput = Readonly<{
  couponCode: string
  /** Server-generated before W06 RESERVED audit; never accepted from the buyer DTO. */
  reservationId?: string
  /** Quote used for the W06 RESERVED receipt; all fields are rechecked under lock. */
  expectedQuote?: CouponReservationQuote
  buyerId: string
  creatorId: string
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  itemRef: string
  itemVersion: string
  marketCode: string
  currency: string
  subtotalMinor: number
  idempotencyKey: string
  requestId: string
  correlationId: string
  w06AuditEventId: string
  platformCouponAuthorized?: boolean
  now?: Date
  ttlMs?: number
}>

export type CouponFinanceTerminalState = 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'UNPAID'

export class CouponReservationError extends SubscriptionRuntimeError {
  constructor(code: string, status: number) {
    super(code, status)
    this.name = 'CouponReservationError'
  }
}

const MAX_RESERVATION_TTL_MS = 15 * 60 * 1000
const MAX_MINOR = Number.MAX_SAFE_INTEGER
const requireBoundedId = (value: unknown, max = 256): string => {
  if (typeof value !== 'string' || value.length < 1 || value.length > max ||
      value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return value
}
const requireSafeMinor = (value: unknown, allowZero = false): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
      value < (allowZero ? 0 : 1) || value > MAX_MINOR) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return value
}
const requireHash = (value: string): string => {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  return value
}
const digestCanonical = async (value: unknown): Promise<string> => {
  const result = await sha256CanonicalJsonForIdempotency(value, 16_384)
  return requireHash(result.slice('sha256:'.length))
}

const withTransaction = async <T>(
  db: W07WebhookPostgresPool,
  work: (client: W07WebhookPostgresClient) => Promise<T>,
): Promise<T> => {
  const client = await db.connect()
  let began = false
  try {
    await client.query('BEGIN')
    began = true
    const result = await work(client)
    await client.query('COMMIT')
    began = false
    return result
  } catch (error) {
    if (began) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof CouponReservationError || error instanceof SubscriptionRuntimeError) throw error
    throw new CouponReservationError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}

const toPublic = (row: ReservationRow, replayed = false): CouponReservation => {
  const subtotalMinor = Number(row.subtotal_minor)
  const discountMinor = Number(row.discount_minor)
  const discountValue = Number(row.discount_value)
  if (!Number.isSafeInteger(row.coupon_version) || row.coupon_version < 1 ||
      !Number.isSafeInteger(discountValue) || discountValue < 1 ||
      !Number.isSafeInteger(subtotalMinor) || subtotalMinor < 1 ||
      !Number.isSafeInteger(discountMinor) || discountMinor < 1 || discountMinor >= subtotalMinor ||
      !Number.isFinite(Date.parse(row.expires_at))) {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  return {
    reservationId: row.reservation_id,
    couponId: row.coupon_id,
    couponVersion: row.coupon_version,
    issuerType: row.issuer_type,
    issuerId: row.issuer_id,
    discountMethod: row.discount_method,
    discountValue,
    refundPolicy: row.refund_policy,
    buyerId: row.buyer_id,
    productType: row.product_type,
    itemRef: row.item_ref,
    itemVersion: row.item_version,
    marketCode: row.market_code,
    currency: row.currency,
    subtotalMinor,
    discountMinor,
    state: row.state,
    orderId: row.order_id,
    expiresAt: new Date(row.expires_at).toISOString(),
    replayed,
  }
}

const requireReceiptContext = (input: Pick<ReserveCouponInput, 'requestId' | 'correlationId' | 'w06AuditEventId'>) => ({
  requestId: requireBoundedId(input.requestId),
  correlationId: requireBoundedId(input.correlationId),
  w06AuditEventId: requireBoundedId(input.w06AuditEventId),
})

const insertOperationReceipt = async (
  client: W07WebhookPostgresClient,
  input: Readonly<{
    couponId: string
    couponVersion: number
    actorId: string
    operation: 'RESERVED' | 'ORDER_ATTACHED' | 'REDEEMED' | 'RELEASED' | 'EXPIRED'
    requestId: string
    correlationId: string
    w06AuditEventId: string
    occurredAt: string
    metadata: Readonly<Record<string, unknown>>
  }>,
): Promise<void> => {
  await client.query(
    'INSERT INTO coupon_operation_receipts ' +
    '(event_id, coupon_id, coupon_version, actor_id, operation, request_id, correlation_id, ' +
    'w06_audit_event_id, occurred_at, metadata_json) ' +
    'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)',
    [
      'cop_' + crypto.randomUUID().replaceAll('-', ''),
      input.couponId,
      input.couponVersion,
      input.actorId,
      input.operation,
      input.requestId,
      input.correlationId,
      input.w06AuditEventId,
      input.occurredAt,
      JSON.stringify(input.metadata),
    ],
  )
}

const reservationSelect =
  'SELECT reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
  'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, version, ' +
  "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at "

/**
 * Atomically reserves one coupon redemption in W07 D1-01. W06 authorization/audit
 * must be completed by the caller before this function; its opaque receipt ID is
 * stored as an operation receipt. No plaintext coupon code is persisted.
 */
/** Locate the buyer's idempotent coupon hold after an exact order-create replay. */
export async function getCouponReservationByIdempotency(
  db: W07WebhookPostgresPool,
  buyerIdInput: string,
  idempotencyKeyInput: string,
): Promise<CouponReservation | null> {
  const buyerId = validatePrincipal(buyerIdInput)
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput)
  const idempotencyKeyHash = await digestCanonical({ buyerId, idempotencyKey })
  const result = await db.query<ReservationRow>(
    reservationSelect + 'FROM coupon_reservations WHERE buyer_id = $1 AND idempotency_key_hash = $2',
    [buyerId, idempotencyKeyHash],
  )
  return result.rows[0] ? toPublic(result.rows[0], true) : null
}

export type CouponReservationQuote = Readonly<{
  couponId: string
  couponVersion: number
  issuerType: 'CREATOR' | 'PLATFORM'
  issuerId: string
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  itemRef: string
  currency: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
  subtotalMinor: number
  discountMinor: number
  marketCode: string
}>

/**
 * Resolve coupon identity only from the immutable finance OrderLine snapshot
 * and the provider Payment row after the webhook handler has committed its
 * signed receipt. Client metadata is never consulted.
 */
export async function getCouponReservationForVerifiedPayment(
  financeDb: W07WebhookPostgresPool,
  membershipDb: W07WebhookPostgresPool,
  paymentIdInput: string,
  merchantIdInput: string,
  expectedPaymentStates: readonly string[] = ['succeeded', 'failed', 'cancelled', 'expired'],
  expectedPayment?: Readonly<{ amountMinor: number; currency: string }>,
): Promise<CouponReservation | null> {
  const paymentId = requireBoundedId(paymentIdInput)
  const merchantId = requireBoundedId(merchantIdInput)
  const finance = await financeDb.query<{
    payment_id: string
    order_id: string
    customer_id: string
    payment_status: string
    payment_amount_minor: number | string
    payment_currency: string
    order_status: string
    order_total_minor: number | string
    order_currency: string
    item_snapshot_json: string
  }>(
    'SELECT p.payment_id, p.order_id, p.customer_id, p.status AS payment_status, ' +
    'p.amount_minor::text AS payment_amount_minor, p.currency AS payment_currency, ' +
    'o.status AS order_status, o.total_minor::text AS order_total_minor, o.currency AS order_currency, ' +
    'ol.item_snapshot_json FROM payments p INNER JOIN orders o ON o.order_id = p.order_id ' +
    'AND o.customer_id = p.customer_id INNER JOIN order_lines ol ON ol.order_id = o.order_id ' +
    "WHERE p.payment_id = $1 AND p.provider = 'hyperswitch' AND p.merchant_id = $2 ORDER BY ol.order_line_id",
    [paymentId, merchantId],
  )
  if (finance.rows.length === 0) return null
  const first = finance.rows[0]!
  const paymentAmount = Number(first.payment_amount_minor)
  const orderTotal = Number(first.order_total_minor)
  if (first.payment_id !== paymentId || !expectedPaymentStates.includes(first.payment_status) ||
      !Number.isSafeInteger(paymentAmount) || paymentAmount < 1 || paymentAmount !== orderTotal ||
      first.payment_currency !== first.order_currency || !/^[A-Z]{3}$/.test(first.order_currency) ||
      (expectedPayment !== undefined && (paymentAmount !== expectedPayment.amountMinor || first.payment_currency !== expectedPayment.currency)) ||
      finance.rows.some((row) => row.payment_id !== first.payment_id || row.order_id !== first.order_id ||
        row.customer_id !== first.customer_id || row.payment_status !== first.payment_status ||
        row.payment_amount_minor !== first.payment_amount_minor || row.payment_currency !== first.payment_currency ||
        row.order_status !== first.order_status || row.order_total_minor !== first.order_total_minor ||
        row.order_currency !== first.order_currency)) {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  const couponSnapshots: Record<string, unknown>[] = []
  for (const row of finance.rows) {
    let snapshot: unknown
    try { snapshot = JSON.parse(row.item_snapshot_json) as unknown }
    catch { throw new CouponReservationError('INTEGRITY_VIOLATION', 500) }
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const coupon = (snapshot as Record<string, unknown>).luckreadCoupon
    if (coupon !== undefined) {
      if (!coupon || typeof coupon !== 'object' || Array.isArray(coupon)) {
        throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
      }
      couponSnapshots.push(coupon as Record<string, unknown>)
    }
  }
  if (couponSnapshots.length === 0) return null
  if (couponSnapshots.length !== 1 || finance.rows.length !== 1 ||
      typeof couponSnapshots[0]!.reservationId !== 'string') {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  const coupon = couponSnapshots[0]!
  const reservationId = coupon.reservationId as string
  const reservation = await getCouponReservationForOrder(membershipDb, first.customer_id, first.order_id)
  if (!reservation || reservation.reservationId !== reservationId ||
      reservation.orderId !== first.order_id || reservation.buyerId !== first.customer_id ||
      reservation.couponId !== coupon.couponId ||
      reservation.couponVersion !== coupon.couponVersion ||
      reservation.discountMinor !== coupon.discountMinor ||
      reservation.subtotalMinor !== coupon.subtotalMinor ||
      reservation.currency !== coupon.currency ||
      reservation.marketCode !== coupon.marketCode) {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  return reservation
}

/** Read the coupon reservation identity from the buyer-owned immutable finance OrderLine snapshot. */
export async function getCouponReservationIdForFinanceOrder(
  financeDb: W07WebhookPostgresPool,
  buyerIdInput: string,
  orderIdInput: string,
): Promise<string | null> {
  const buyerId = validatePrincipal(buyerIdInput)
  const orderId = requireBoundedId(orderIdInput)
  const result = await financeDb.query<{ item_snapshot_json: string }>(
    'SELECT ol.item_snapshot_json FROM order_lines ol INNER JOIN orders o ON o.order_id = ol.order_id ' +
    'WHERE o.order_id = $1 AND o.customer_id = $2 ORDER BY ol.order_line_id',
    [orderId, buyerId],
  )
  const reservations: string[] = []
  for (const row of result.rows) {
    let snapshot: unknown
    try { snapshot = JSON.parse(row.item_snapshot_json) as unknown }
    catch { throw new CouponReservationError('INTEGRITY_VIOLATION', 500) }
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const coupon = (snapshot as Record<string, unknown>).luckreadCoupon
    if (coupon === undefined) continue
    if (!coupon || typeof coupon !== 'object' || Array.isArray(coupon) ||
        typeof (coupon as Record<string, unknown>).reservationId !== 'string') {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    reservations.push((coupon as Record<string, unknown>).reservationId as string)
  }
  if (reservations.length === 0) return null
  if (reservations.length !== 1 || result.rows.length !== 1 ||
      !/^cpr_[a-f0-9]{32}$/.test(reservations[0]!)) {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  return reservations[0]!
}

/** Resolve the buyer-owned reservation for a finance order before a payment attempt. */
export async function getCouponReservationForOrder(
  db: W07WebhookPostgresPool,
  buyerIdInput: string,
  orderIdInput: string,
): Promise<CouponReservation | null> {
  const buyerId = validatePrincipal(buyerIdInput)
  const orderId = requireBoundedId(orderIdInput)
  const result = await db.query<ReservationRow>(
    reservationSelect + 'FROM coupon_reservations WHERE buyer_id = $1 AND order_id = $2',
    [buyerId, orderId],
  )
  if (result.rows.length > 1) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  return result.rows[0] ? toPublic(result.rows[0], true) : null
}

/** Read-only preflight; the reservation transaction revalidates every field. */
export async function previewCouponReservation(
  db: W07WebhookPostgresPool,
  input: Readonly<{
    couponCode: string
    buyerId: string
    creatorId: string
    productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
    itemRef: string
    currency: string
    subtotalMinor: number
    marketCode: string
    platformCouponAuthorized?: boolean
    now?: Date
  }>,
): Promise<CouponReservationQuote> {
  validatePrincipal(input.buyerId)
  const creatorId = validatePrincipal(input.creatorId)
  const itemRef = requireBoundedId(input.itemRef)
  const subtotalMinor = requireSafeMinor(input.subtotalMinor)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime()) || !isCatalogMarketCode(input.marketCode) ||
      !/^[A-Z]{3}$/.test(input.currency) ||
      !['MEMBERSHIP_PLAN', 'SINGLE_ARTICLE'].includes(input.productType)) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const codeDigest = await digestCouponCode(input.couponCode)
  const result = await db.query<CouponRow>(
    'SELECT d.coupon_id, d.issuer_type, d.issuer_id, d.current_version, d.status, ' +
    'v.coupon_version, v.creator_id, v.product_type, v.scope_ref, v.currency, v.discount_method, ' +
    'v.fixed_amount_minor, v.percentage_basis_points, v.minimum_subtotal_minor, v.maximum_redemptions, ' +
    'v.per_buyer_limit, v.eligible_buyer_rules_json, v.refund_policy, v.starts_at::text AS starts_at, ' +
    'v.ends_at::text AS ends_at FROM coupon_versions v INNER JOIN coupon_definitions d ' +
    'ON d.coupon_id = v.coupon_id WHERE d.code_digest = $1 AND d.current_version = v.coupon_version ' +
    "AND d.status = 'PUBLISHED' AND v.starts_at <= $2 AND v.ends_at > $2",
    [codeDigest, now.toISOString()],
  )
  const coupon = result.rows[0]
  if (!coupon || coupon.product_type !== input.productType || coupon.scope_ref !== itemRef ||
      coupon.currency !== input.currency ||
      (coupon.issuer_type === 'CREATOR' && (coupon.issuer_id !== creatorId || coupon.creator_id !== creatorId)) ||
      (coupon.issuer_type === 'PLATFORM' && (input.platformCouponAuthorized !== true ||
        (coupon.creator_id !== null && coupon.creator_id !== creatorId))) ||
      coupon.status !== 'PUBLISHED' || !coupon.eligible_buyer_rules_json ||
      typeof coupon.eligible_buyer_rules_json !== 'object' || Array.isArray(coupon.eligible_buyer_rules_json) ||
      Object.keys(coupon.eligible_buyer_rules_json as Record<string, unknown>).length !== 0) {
    throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
  }
  const minimumSubtotalMinor = Number(coupon.minimum_subtotal_minor)
  if (!Number.isSafeInteger(minimumSubtotalMinor) || minimumSubtotalMinor < 0 ||
      subtotalMinor < minimumSubtotalMinor) {
    throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
  }
  const definition = coupon.discount_method === 'FIXED_AMOUNT'
    ? { method: 'FIXED_AMOUNT' as const, currency: coupon.currency, amountMinor: Number(coupon.fixed_amount_minor) }
    : { method: 'PERCENT_BPS' as const, basisPoints: Number(coupon.percentage_basis_points) }
  let discount: ReturnType<typeof calculateCouponDiscount>
  try {
    discount = calculateCouponDiscount({ subtotalMinor, currency: input.currency, minimumSubtotalMinor, definition })
  } catch {
    throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
  }
  const discountValue = Number(coupon.discount_method === 'FIXED_AMOUNT'
    ? coupon.fixed_amount_minor : coupon.percentage_basis_points)
  if (!Number.isSafeInteger(coupon.coupon_version) || coupon.coupon_version < 1 ||
      !Number.isSafeInteger(discountValue) || discountValue < 1) {
    throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  }
  return {
    couponId: coupon.coupon_id,
    couponVersion: coupon.coupon_version,
    issuerType: coupon.issuer_type,
    issuerId: coupon.issuer_id,
    productType: input.productType,
    itemRef,
    currency: input.currency,
    discountMethod: discount.method,
    discountValue,
    subtotalMinor,
    discountMinor: discount.discountMinor,
    marketCode: input.marketCode,
  }
}

export async function reserveCouponCapacity(
  db: W07WebhookPostgresPool,
  input: ReserveCouponInput,
): Promise<CouponReservation> {
  const buyerId = validatePrincipal(input.buyerId)
  const creatorId = validatePrincipal(input.creatorId)
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey)
  const itemRef = requireBoundedId(input.itemRef)
  const itemVersion = requireBoundedId(input.itemVersion)
  const receipt = requireReceiptContext(input)
  const now = input.now ?? new Date()
  const ttlMs = input.ttlMs ?? MAX_RESERVATION_TTL_MS
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 30_000 || ttlMs > MAX_RESERVATION_TTL_MS ||
      !isCatalogMarketCode(input.marketCode) || !/^[A-Z]{3}$/.test(input.currency) ||
      !['MEMBERSHIP_PLAN', 'SINGLE_ARTICLE'].includes(input.productType)) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const subtotalMinor = requireSafeMinor(input.subtotalMinor)
  const codeDigest = await digestCouponCode(input.couponCode)
  const idempotencyKeyHash = await digestCanonical({ buyerId, idempotencyKey })
  const requestFingerprint = await digestCanonical({
    codeDigest, buyerId, creatorId, productType: input.productType, itemRef, itemVersion,
    marketCode: input.marketCode, currency: input.currency, subtotalMinor,
  })
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString()
  const reservationId = input.reservationId === undefined
    ? 'cpr_' + crypto.randomUUID().replaceAll('-', '')
    : requireBoundedId(input.reservationId)

  return withTransaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      buyerId + ':' + idempotencyKeyHash,
    ])
    const existing = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE buyer_id = $1 AND idempotency_key_hash = $2 FOR UPDATE',
      [buyerId, idempotencyKeyHash],
    )
    if (existing.rows[0]) {
      const fingerprint = await client.query<{ request_fingerprint: string }>(
        'SELECT request_fingerprint FROM coupon_reservations WHERE reservation_id = $1',
        [existing.rows[0].reservation_id],
      )
      if (fingerprint.rows[0]?.request_fingerprint !== requestFingerprint) {
        throw new CouponReservationError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409)
      }
      return toPublic(existing.rows[0], true)
    }

    const couponResult = await client.query<CouponRow>(
      'SELECT d.coupon_id, d.issuer_type, d.issuer_id, d.current_version, d.status, ' +
      'v.coupon_version, v.creator_id, v.product_type, v.scope_ref, v.currency, v.discount_method, ' +
      'v.fixed_amount_minor, v.percentage_basis_points, v.minimum_subtotal_minor, v.maximum_redemptions, ' +
      'v.per_buyer_limit, v.eligible_buyer_rules_json, v.refund_policy, v.starts_at::text AS starts_at, ' +
      'v.ends_at::text AS ends_at FROM coupon_versions v INNER JOIN coupon_definitions d ' +
      'ON d.coupon_id = v.coupon_id WHERE d.code_digest = $1 AND d.current_version = v.coupon_version ' +
      "AND d.status = 'PUBLISHED' AND v.starts_at <= $2 AND v.ends_at > $2 FOR UPDATE OF d",
      [codeDigest, now.toISOString()],
    )
    const coupon = couponResult.rows[0]
    // All non-eligible cases intentionally collapse to the same public error.
    if (!coupon || coupon.product_type !== input.productType || coupon.scope_ref !== itemRef ||
        coupon.currency !== input.currency ||
        (coupon.issuer_type === 'CREATOR' && (coupon.issuer_id !== creatorId || coupon.creator_id !== creatorId)) ||
        (coupon.issuer_type === 'PLATFORM' && (input.platformCouponAuthorized !== true ||
          (coupon.creator_id !== null && coupon.creator_id !== creatorId))) ||
        coupon.status !== 'PUBLISHED') {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }
    const minSubtotal = Number(coupon.minimum_subtotal_minor)
    if (!Number.isSafeInteger(minSubtotal) || minSubtotal < 0 || subtotalMinor < minSubtotal) {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }
    if (!coupon.eligible_buyer_rules_json || typeof coupon.eligible_buyer_rules_json !== 'object' ||
        Array.isArray(coupon.eligible_buyer_rules_json) ||
        Object.keys(coupon.eligible_buyer_rules_json as Record<string, unknown>).length !== 0) {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }

    const definition = coupon.discount_method === 'FIXED_AMOUNT'
      ? {
          method: 'FIXED_AMOUNT' as const,
          currency: coupon.currency,
          amountMinor: Number(coupon.fixed_amount_minor),
        }
      : {
          method: 'PERCENT_BPS' as const,
          basisPoints: Number(coupon.percentage_basis_points),
        }
    let discount
    try {
      discount = calculateCouponDiscount({
        subtotalMinor,
        currency: input.currency,
        minimumSubtotalMinor: minSubtotal,
        definition,
      })
    } catch {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }
    const quote = input.expectedQuote
    if (quote && (
      quote.couponId !== coupon.coupon_id ||
      quote.couponVersion !== coupon.coupon_version ||
      quote.issuerType !== coupon.issuer_type ||
      quote.issuerId !== coupon.issuer_id ||
      quote.productType !== input.productType ||
      quote.itemRef !== itemRef ||
      quote.currency !== input.currency ||
      quote.marketCode !== input.marketCode ||
      quote.subtotalMinor !== subtotalMinor ||
      quote.discountMethod !== discount.method ||
      quote.discountMinor !== discount.discountMinor ||
      quote.discountValue !== discount.value
    )) {
      throw new CouponReservationError('CONFLICT', 409)
    }

    await client.query(
      'INSERT INTO coupon_capacity_counters (coupon_id, coupon_version, reserved_count, redeemed_count, updated_at) ' +
      'VALUES ($1, $2, 0, 0, $3) ON CONFLICT (coupon_id, coupon_version) DO NOTHING',
      [coupon.coupon_id, coupon.coupon_version, now.toISOString()],
    )
    await client.query(
      'INSERT INTO coupon_buyer_counters (coupon_id, coupon_version, buyer_id, reserved_count, redeemed_count, updated_at) ' +
      'VALUES ($1, $2, $3, 0, 0, $4) ON CONFLICT (coupon_id, coupon_version, buyer_id) DO NOTHING',
      [coupon.coupon_id, coupon.coupon_version, buyerId, now.toISOString()],
    )
    const capacityResult = await client.query<{
      reserved_count: number | string
      redeemed_count: number | string
      version: number
    }>(
      'SELECT reserved_count, redeemed_count, version FROM coupon_capacity_counters ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 FOR UPDATE',
      [coupon.coupon_id, coupon.coupon_version],
    )
    const buyerResult = await client.query<{
      reserved_count: number | string
      redeemed_count: number | string
      version: number
    }>(
      'SELECT reserved_count, redeemed_count, version FROM coupon_buyer_counters ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND buyer_id = $3 FOR UPDATE',
      [coupon.coupon_id, coupon.coupon_version, buyerId],
    )
    const capacity = capacityResult.rows[0]
    const buyer = buyerResult.rows[0]
    if (!capacity || !buyer) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    const reserved = Number(capacity.reserved_count)
    const redeemed = Number(capacity.redeemed_count)
    const buyerReserved = Number(buyer.reserved_count)
    const buyerRedeemed = Number(buyer.redeemed_count)
    if (![reserved, redeemed, buyerReserved, buyerRedeemed].every(Number.isSafeInteger) ||
        reserved < 0 || redeemed < 0 || buyerReserved < 0 || buyerRedeemed < 0) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const maxRedemptions = coupon.maximum_redemptions === null ? null : Number(coupon.maximum_redemptions)
    if (maxRedemptions !== null &&
        (!Number.isSafeInteger(maxRedemptions) || maxRedemptions < 1 || reserved + redeemed >= maxRedemptions)) {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }
    if (buyerReserved + buyerRedeemed >= coupon.per_buyer_limit) {
      throw new CouponReservationError('COUPON_NOT_AVAILABLE', 404)
    }

    const capacityUpdate = await client.query(
      'UPDATE coupon_capacity_counters SET reserved_count = reserved_count + 1, version = version + 1, updated_at = $3 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND version = $4',
      [coupon.coupon_id, coupon.coupon_version, now.toISOString(), capacity.version],
    )
    const buyerUpdate = await client.query(
      'UPDATE coupon_buyer_counters SET reserved_count = reserved_count + 1, version = version + 1, updated_at = $4 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND buyer_id = $3 AND version = $5',
      [coupon.coupon_id, coupon.coupon_version, buyerId, now.toISOString(), buyer.version],
    )
    if (capacityUpdate.rowCount !== 1 || buyerUpdate.rowCount !== 1) {
      throw new CouponReservationError('CONFLICT', 409)
    }

    const inserted = await client.query<ReservationRow>(
      'INSERT INTO coupon_reservations (reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, ' +
      'discount_method, discount_value, refund_policy, buyer_id, idempotency_key_hash, request_fingerprint, ' +
      'product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, ' +
      'state, order_id, version, expires_at, created_at, updated_at) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'RESERVED',NULL,1,$19,$20,$20) RETURNING " +
      'reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
      'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [
        reservationId, coupon.coupon_id, coupon.coupon_version, coupon.issuer_type, coupon.issuer_id,
        discount.method, discount.value, coupon.refund_policy, buyerId, idempotencyKeyHash,
        requestFingerprint, input.productType, itemRef, itemVersion, input.marketCode, input.currency,
        subtotalMinor, discount.discountMinor, expiresAt, now.toISOString(),
      ],
    )
    const row = inserted.rows[0]
    if (!row) throw new CouponReservationError('SERVICE_UNAVAILABLE', 503)
    await insertOperationReceipt(client, {
      couponId: coupon.coupon_id,
      couponVersion: coupon.coupon_version,
      actorId: buyerId,
      operation: 'RESERVED',
      ...receipt,
      occurredAt: now.toISOString(),
      metadata: {
        reservationId,
        productType: input.productType,
        itemRef,
        itemVersion,
        marketCode: input.marketCode,
        currency: input.currency,
        subtotalMinor,
        discountMinor: discount.discountMinor,
        discountMethod: discount.method,
        discountValue: discount.value,
      },
    })
    return toPublic(row)
  })
}

/** Attach the finance-owned D1-04 order reference after immutable order creation. */
export async function attachCouponReservationOrder(
  db: W07WebhookPostgresPool,
  input: Readonly<{
    reservationId: string
    orderId: string
    actorId: string
    requestId: string
    correlationId: string
    w06AuditEventId: string
    now?: Date
  }>,
): Promise<CouponReservation> {
  const reservationId = requireBoundedId(input.reservationId)
  const orderId = requireBoundedId(input.orderId)
  const actorId = validatePrincipal(input.actorId)
  const receipt = requireReceiptContext(input)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)
  return withTransaction(db, async (client) => {
    const result = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE reservation_id = $1 FOR UPDATE',
      [reservationId],
    )
    const row = result.rows[0]
    if (!row) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (row.state === 'ORDER_ATTACHED' && row.order_id === orderId) return toPublic(row, true)
    if (row.state !== 'RESERVED' || row.order_id !== null || Date.parse(row.expires_at) <= now.getTime()) {
      throw new CouponReservationError('INVALID_STATE', 409)
    }
    const updated = await client.query<ReservationRow>(
      'UPDATE coupon_reservations SET state = \'ORDER_ATTACHED\', order_id = $2, version = version + 1, updated_at = $3 ' +
      "WHERE reservation_id = $1 AND state = 'RESERVED' AND version = $4 RETURNING " +
      'reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
      'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, orderId, now.toISOString(), Number(row.version)],
    )
    if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
    await insertOperationReceipt(client, {
      couponId: row.coupon_id, couponVersion: row.coupon_version, actorId,
      operation: 'ORDER_ATTACHED', ...receipt, occurredAt: now.toISOString(),
      metadata: { reservationId, orderId },
    })
    return toPublic(updated.rows[0])
  })
}

/** Commit coupon capacity only after a signed, finance-authoritative payment success. */
export async function commitCouponRedemption(
  db: W07WebhookPostgresPool,
  input: Readonly<{
    reservationId: string
    orderId: string
    actorId: string
    requestId: string
    correlationId: string
    w06AuditEventId: string
    now?: Date
  }>,
): Promise<CouponReservation> {
  const reservationId = requireBoundedId(input.reservationId)
  const orderId = requireBoundedId(input.orderId)
  const actorId = validatePrincipal(input.actorId)
  const receipt = requireReceiptContext(input)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)
  return withTransaction(db, async (client) => {
    const result = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE reservation_id = $1 FOR UPDATE',
      [reservationId],
    )
    const row = result.rows[0]
    if (!row) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (row.state === 'REDEEMED' && row.order_id === orderId) return toPublic(row, true)
    if (row.state !== 'ORDER_ATTACHED' || row.order_id !== orderId) {
      throw new CouponReservationError('INVALID_STATE', 409)
    }
    const capacity = await client.query<{ version: number }>(
      'UPDATE coupon_capacity_counters SET reserved_count = reserved_count - 1, redeemed_count = redeemed_count + 1, ' +
      'version = version + 1, updated_at = $3 WHERE coupon_id = $1 AND coupon_version = $2 AND reserved_count > 0 ' +
      'RETURNING version',
      [row.coupon_id, row.coupon_version, now.toISOString()],
    )
    const buyer = await client.query<{ version: number }>(
      'UPDATE coupon_buyer_counters SET reserved_count = reserved_count - 1, redeemed_count = redeemed_count + 1, ' +
      'version = version + 1, updated_at = $4 WHERE coupon_id = $1 AND coupon_version = $2 AND buyer_id = $3 AND reserved_count > 0 ' +
      'RETURNING version',
      [row.coupon_id, row.coupon_version, row.buyer_id, now.toISOString()],
    )
    if (capacity.rowCount !== 1 || buyer.rowCount !== 1) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    const updated = await client.query<ReservationRow>(
      'UPDATE coupon_reservations SET state = \'REDEEMED\', redeemed_at = $2, version = version + 1, updated_at = $2 ' +
      "WHERE reservation_id = $1 AND state = 'ORDER_ATTACHED' AND order_id = $3 RETURNING " +
      'reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
      'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, now.toISOString(), orderId],
    )
    if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
    await insertOperationReceipt(client, {
      couponId: row.coupon_id, couponVersion: row.coupon_version, actorId,
      operation: 'REDEEMED', ...receipt, occurredAt: now.toISOString(),
      metadata: { reservationId, orderId },
    })
    return toPublic(updated.rows[0])
  })
}

/**
 * Holds the D1-01 reservation row lock while the caller creates a finance-side
 * payment attempt. Reconciliation uses the same lock before its final D1-04
 * read, preventing a stale unpaid observation from racing a new payment attempt.
 */
export async function withActiveCouponReservationLock<T>(
  db: W07WebhookPostgresPool,
  reservationIdInput: string,
  orderIdInput: string,
  work: (reservationExpired: boolean) => Promise<T>,
  now = new Date(),
  allowExpiredReplay?: (value: T) => boolean,
): Promise<T> {
  const reservationId = requireBoundedId(reservationIdInput)
  const orderId = requireBoundedId(orderIdInput)
  if (!Number.isFinite(now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const outcome = await withTransaction(db, async (client) => {
    const result = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE reservation_id = $1 FOR UPDATE',
      [reservationId],
    )
    const row = result.rows[0]
    if (!row) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    const expired = Date.parse(row.expires_at) <= now.getTime()
    if (row.state !== 'ORDER_ATTACHED' || row.order_id !== orderId ||
        !Number.isFinite(Date.parse(row.expires_at)) || (expired && !allowExpiredReplay)) {
      throw new CouponReservationError('INVALID_STATE', 409)
    }
    try {
      const value = await work(expired)
      if (expired && !allowExpiredReplay?.(value)) {
        throw new CouponReservationError('INVALID_STATE', 409)
      }
      return { ok: true as const, value }
    } catch (error) {
      return { ok: false as const, error }
    }
  })
  if (!outcome.ok) throw outcome.error
  return outcome.value
}

/**
 * Release only after D1-04 proves the order has no successful or nonterminal
 * payment. The final finance read occurs while holding the same D1-01 row lock
 * used by withActiveCouponReservationLock during payment-attempt creation.
 */
export async function releaseCouponReservationAfterFinanceTerminal(
  membershipDb: W07WebhookPostgresPool,
  financeDb: W07WebhookPostgresPool,
  input: Readonly<{
    reservationId: string
    orderId: string
    actorId: string
    requestId: string
    correlationId: string
    w06AuditEventId: string
    now?: Date
  }>,
): Promise<CouponReservation | null> {
  const reservationId = requireBoundedId(input.reservationId)
  const orderId = requireBoundedId(input.orderId)
  const actorId = validatePrincipal(input.actorId)
  const receipt = requireReceiptContext(input)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)

  return withTransaction(membershipDb, async (client) => {
    const result = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE reservation_id = $1 FOR UPDATE',
      [reservationId],
    )
    const row = result.rows[0]
    if (!row) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (row.state === 'RELEASED' && row.order_id === orderId) return toPublic(row, true)
    if (row.state !== 'ORDER_ATTACHED' || row.order_id !== orderId) {
      throw new CouponReservationError('INVALID_STATE', 409)
    }

    const finance = await financeDb.query<{
      customer_id: string
      order_status: string
      payment_count: number | string
      all_terminal_unpaid: boolean | null
    }>(
      "SELECT o.customer_id, o.status AS order_status, COUNT(p.payment_id)::integer AS payment_count, " +
      "COALESCE(BOOL_AND(p.status IN ('failed', 'cancelled', 'expired')) " +
      "FILTER (WHERE p.payment_id IS NOT NULL), false) AS all_terminal_unpaid " +
      "FROM orders o LEFT JOIN payments p ON p.order_id = o.order_id AND p.provider = 'hyperswitch' " +
      "WHERE o.order_id = $1 GROUP BY o.customer_id, o.status",
      [orderId],
    )
    const financeRow = finance.rows[0]
    if (!financeRow || financeRow.customer_id !== row.buyer_id) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const paymentCount = Number(financeRow.payment_count)
    const noPaymentTerminal = paymentCount === 0 &&
      ['CANCELLED', 'FAILED'].includes(financeRow.order_status)
    const paymentsTerminalUnpaid = paymentCount > 0 && financeRow.all_terminal_unpaid === true
    if (!noPaymentTerminal && !paymentsTerminalUnpaid) return null

    const capacity = await client.query<{ version: number }>(
      'UPDATE coupon_capacity_counters SET reserved_count = reserved_count - 1, version = version + 1, updated_at = $3 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND reserved_count > 0 RETURNING version',
      [row.coupon_id, row.coupon_version, now.toISOString()],
    )
    const buyer = await client.query<{ version: number }>(
      'UPDATE coupon_buyer_counters SET reserved_count = reserved_count - 1, version = version + 1, updated_at = $4 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND buyer_id = $3 AND reserved_count > 0 RETURNING version',
      [row.coupon_id, row.coupon_version, row.buyer_id, now.toISOString()],
    )
    if (capacity.rowCount !== 1 || buyer.rowCount !== 1) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const updated = await client.query<ReservationRow>(
      "UPDATE coupon_reservations SET state = 'RELEASED', released_at = $2, version = version + 1, updated_at = $2 " +
      "WHERE reservation_id = $1 AND state = 'ORDER_ATTACHED' AND order_id = $3 RETURNING " +
      'reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
      'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, now.toISOString(), orderId],
    )
    if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
    await insertOperationReceipt(client, {
      couponId: row.coupon_id, couponVersion: row.coupon_version, actorId,
      operation: 'RELEASED', ...receipt, occurredAt: now.toISOString(),
      metadata: {
        reservationId,
        orderId,
        financeOrderStatus: financeRow.order_status,
        paymentCount,
        proof: 'D1_04_ALL_PAYMENT_ATTEMPTS_TERMINAL_UNPAID',
      },
    })
    return toPublic(updated.rows[0])
  })
}

/** Release an expired reservation that never acquired a finance-owned order. */
export async function expireUnattachedCouponReservation(
  db: W07WebhookPostgresPool,
  input: Readonly<{
    reservationId: string
    actorId: string
    requestId: string
    correlationId: string
    w06AuditEventId: string
    now?: Date
  }>,
): Promise<CouponReservation> {
  const reservationId = requireBoundedId(input.reservationId)
  const actorId = validatePrincipal(input.actorId)
  const receipt = requireReceiptContext(input)
  const now = input.now ?? new Date()
  if (!Number.isFinite(now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)
  return withTransaction(db, async (client) => {
    const result = await client.query<ReservationRow>(
      reservationSelect + 'FROM coupon_reservations WHERE reservation_id = $1 FOR UPDATE',
      [reservationId],
    )
    const row = result.rows[0]
    if (!row) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (row.state === 'RELEASED' && row.order_id === null && Date.parse(row.expires_at) <= now.getTime()) {
      return toPublic(row, true)
    }
    if (row.state !== 'RESERVED' || row.order_id !== null ||
        !Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) > now.getTime()) {
      throw new CouponReservationError('INVALID_STATE', 409)
    }
    const capacity = await client.query<{ version: number }>(
      'UPDATE coupon_capacity_counters SET reserved_count = reserved_count - 1, version = version + 1, updated_at = $3 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND reserved_count > 0 RETURNING version',
      [row.coupon_id, row.coupon_version, now.toISOString()],
    )
    const buyer = await client.query<{ version: number }>(
      'UPDATE coupon_buyer_counters SET reserved_count = reserved_count - 1, version = version + 1, updated_at = $4 ' +
      'WHERE coupon_id = $1 AND coupon_version = $2 AND buyer_id = $3 AND reserved_count > 0 RETURNING version',
      [row.coupon_id, row.coupon_version, row.buyer_id, now.toISOString()],
    )
    if (capacity.rowCount !== 1 || buyer.rowCount !== 1) {
      throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    }
    const updated = await client.query<ReservationRow>(
      "UPDATE coupon_reservations SET state = 'RELEASED', released_at = $2, version = version + 1, updated_at = $2 " +
      "WHERE reservation_id = $1 AND state = 'RESERVED' AND order_id IS NULL RETURNING " +
      'reservation_id, coupon_id, coupon_version, issuer_type, issuer_id, discount_method, discount_value, refund_policy, ' +
      'buyer_id, product_type, item_ref, item_version, market_code, currency, subtotal_minor, discount_minor, state, order_id, ' +
      "to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at",
      [reservationId, now.toISOString()],
    )
    if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
    await insertOperationReceipt(client, {
      couponId: row.coupon_id,
      couponVersion: row.coupon_version,
      actorId,
      operation: 'EXPIRED',
      ...receipt,
      occurredAt: now.toISOString(),
      metadata: { reservationId, expiresAt: row.expires_at, proof: 'RESERVATION_EXPIRED_WITHOUT_ORDER' },
    })
    return toPublic(updated.rows[0])
  })
}

/** Bounded read-only reconciliation candidates; callers must re-read D1-04 before release. */
export async function listExpiredCouponReservationsForReconciliation(
  db: W07WebhookPostgresPool,
  limit = 50,
  now = new Date(),
): Promise<readonly CouponReservation[]> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isFinite(now.getTime())) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const result = await db.query<ReservationRow>(
    reservationSelect +
    "FROM coupon_reservations WHERE state IN ('RESERVED', 'ORDER_ATTACHED') AND expires_at <= $1 " +
    'ORDER BY expires_at, reservation_id LIMIT $2',
    [now.toISOString(), limit],
  )
  return result.rows.map((row) => toPublic(row))
}
