import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { transitionEntitlementGrant, type GrantStatus } from './entitlement-grant-postgres.js'
import { reconcilePaidGroupSeatPoolFinancialTerminal } from './group-seat-pool-financial-reconciliation-postgres.js'

type RefundSourceRow = Readonly<{
  refund_id: string
  order_id: string
  customer_id: string
  payment_id: string
  merchant_id: string
  amount_minor: string | number
  currency: string
  status: string
}>
type OrderLineRow = Readonly<{
  order_line_id: string
  item_type: string
  quantity: string | number
  line_total_minor: string | number
  item_ref?: string
  item_version?: string
  item_snapshot_json?: string
  unit_amount_minor?: string | number
  line_subtotal_minor?: string | number
  line_discount_minor?: string | number
  line_tax_minor?: string | number
}>
type SubscriptionRow = Readonly<{
  subscription_id: string
  subscriber_id: string
  creator_id: string
}>
type GrantRow = Readonly<{
  grant_id: string
  status: GrantStatus
  version: string | number
  source_type: string
  source_id: string
  beneficiary_id: string
  owner_type: string
  owner_id: string
  entitlement_key?: string
  resource_scope_type?: string
  resource_scope_id?: string
}>

export type RefundSourceGrantReconciliationResult = Readonly<{
  outcome: 'APPLIED' | 'ALREADY_APPLIED' | 'RECONCILIATION_REQUIRED'
  grantCount: number
  reasonCode?: string
}>

function safeInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}

type GroupSeatPurchaseSnapshot = Readonly<{
  groupWorkspaceId: string
  seatCount: number
  planId: string
  planVersion: number
  creatorId: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  currency: string
  unitAmountMinor: number
  lineSubtotalMinor: number
}>

/** Returns null for ordinary membership lines and false for a malformed group-seat marker. */
function groupSeatPurchaseSnapshot(
  line: OrderLineRow,
  orderCurrency: string,
): GroupSeatPurchaseSnapshot | null | false {
  if (!line.item_snapshot_json) return null
  let raw: unknown
  try { raw = JSON.parse(line.item_snapshot_json) as unknown } catch { return false }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  const snapshot = raw as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(snapshot, 'groupSeatPurchase')) return null
  const marker = snapshot.groupSeatPurchase
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return false
  const group = marker as Record<string, unknown>
  if (Object.keys(group).sort().join(',') !== 'groupWorkspaceId,seatCount,version' ||
      group.version !== 1 || !validId(group.groupWorkspaceId) ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(group.groupWorkspaceId) ||
      !Number.isSafeInteger(group.seatCount) || Number(group.seatCount) < 1 || Number(group.seatCount) > 500 ||
      !/^plan_[a-f0-9]{64}$/.test(line.item_ref ?? '') ||
      !Number.isSafeInteger(Number(snapshot.planVersion)) || Number(snapshot.planVersion) < 1 ||
      snapshot.planId !== line.item_ref || String(snapshot.planVersion) !== line.item_version ||
      !validId(snapshot.creatorId) ||
      (snapshot.billingInterval !== 'MONTHLY' && snapshot.billingInterval !== 'YEARLY') ||
      snapshot.currency !== orderCurrency || !/^[A-Z]{3}$/.test(orderCurrency)) return false

  const unitAmount = safeInteger(line.unit_amount_minor)
  const subtotal = safeInteger(line.line_subtotal_minor)
  const discount = safeInteger(line.line_discount_minor)
  const tax = safeInteger(line.line_tax_minor)
  const lineTotal = safeInteger(line.line_total_minor)
  const quantity = safeInteger(line.quantity)
  const total = unitAmount === null ? Number.NaN : unitAmount * Number(group.seatCount)
  const priceMode = snapshot.priceMode === undefined ? 'FIXED' : snapshot.priceMode
  const selectedAmount = priceMode === 'FLEXIBLE' ? snapshot.selectedAmountMinor : snapshot.priceMinor
  const chargedAmount = snapshot.chargedAmountMinor === undefined ? selectedAmount : snapshot.chargedAmountMinor
  const offerKind = snapshot.offerKind === undefined ? 'STANDARD' : snapshot.offerKind
  const trialPeriodDays = snapshot.trialPeriodDays === undefined ? 0 : snapshot.trialPeriodDays
  if (unitAmount === null || unitAmount < 1 || subtotal === null || discount !== 0 ||
      tax === null || lineTotal === null || quantity !== Number(group.seatCount) ||
      !Number.isSafeInteger(total) || subtotal !== total || lineTotal !== subtotal + tax ||
      !Number.isSafeInteger(selectedAmount) || Number(selectedAmount) !== unitAmount ||
      !Number.isSafeInteger(chargedAmount) || Number(chargedAmount) !== unitAmount ||
      (priceMode !== 'FIXED' && priceMode !== 'FLEXIBLE') || offerKind !== 'STANDARD' ||
      !Number.isSafeInteger(trialPeriodDays) || Number(trialPeriodDays) !== 0 ||
      snapshot.membershipGift !== undefined || snapshot.subscriptionChange !== undefined) return false

  return {
    groupWorkspaceId: group.groupWorkspaceId,
    seatCount: Number(group.seatCount),
    planId: line.item_ref!,
    planVersion: Number(snapshot.planVersion),
    creatorId: snapshot.creatorId,
    billingInterval: snapshot.billingInterval,
    currency: orderCurrency,
    unitAmountMinor: unitAmount,
    lineSubtotalMinor: subtotal,
  }
}

async function reconcileGroupSeatPoolFinancialEvent(
  membershipPool: W07WebhookPostgresPool,
  input: Readonly<{
    orderId: string
    orderLineId: string
    paymentId: string
    purchaserUserId: string
    snapshot: GroupSeatPurchaseSnapshot
    terminal: 'REFUND' | 'LOST_DISPUTE'
    financialEventId: string
    now: string
  }>,
): Promise<RefundSourceGrantReconciliationResult> {
  const result = await reconcilePaidGroupSeatPoolFinancialTerminal(membershipPool, {
    orderId: input.orderId,
    orderLineId: input.orderLineId,
    paymentId: input.paymentId,
    groupWorkspaceId: input.snapshot.groupWorkspaceId,
    purchaserUserId: input.purchaserUserId,
    creatorId: input.snapshot.creatorId,
    planId: input.snapshot.planId,
    planVersion: input.snapshot.planVersion,
    billingInterval: input.snapshot.billingInterval,
    seatCount: input.snapshot.seatCount,
    currency: input.snapshot.currency,
    unitAmountMinor: input.snapshot.unitAmountMinor,
    lineSubtotalMinor: input.snapshot.lineSubtotalMinor,
    terminal: input.terminal,
    financialEventId: input.financialEventId,
    now: input.now,
  })
  return {
    outcome: result.outcome,
    grantCount: result.grantCount,
    ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}),
  }
}

async function reconcileSingleArticlePurchaseGrant(
  membershipPool: W07WebhookPostgresPool,
  orderId: string,
  customerId: string,
  line: OrderLineRow,
  terminalStatus: 'REFUNDED' | 'REVOKED',
  reason: string,
  idempotencyPrefix: string,
  correlationId: string,
  now: string,
): Promise<RefundSourceGrantReconciliationResult> {
  if (line.item_type !== 'SINGLE_ARTICLE' || !validId(line.order_line_id) ||
      safeInteger(line.quantity) !== 1 || safeInteger(line.line_total_minor) === null ||
      !validId(line.item_ref) || !line.item_version || !line.item_snapshot_json) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_LINE_INVALID' }
  }
  let raw: unknown
  try { raw = JSON.parse(line.item_snapshot_json) as unknown } catch {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_SNAPSHOT_INVALID' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_SNAPSHOT_INVALID' }
  }
  const snapshot = raw as Record<string, unknown>
  if (snapshot.offerId !== line.item_ref || snapshot.offerVersion !== Number(line.item_version) ||
      !validId(snapshot.contentId) || !validId(snapshot.contentVersion) ||
      !validId(snapshot.creatorId) || snapshot.sellerRole !== 'CREATOR' ||
      snapshot.sellerId !== snapshot.creatorId || snapshot.entitlementKey !== 'content.purchase' ||
      snapshot.sourceType !== 'SINGLE_CONTENT_PURCHASE' || !validId(snapshot.rightsDecisionId) ||
      !Number.isSafeInteger(snapshot.rightsDecisionVersion) || Number(snapshot.rightsDecisionVersion) < 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_SNAPSHOT_MISMATCH' }
  }
  const sourceId = 'commerce-order:' + orderId + ':line:' + line.order_line_id
  const grants = await membershipPool.query<GrantRow & Record<string, unknown>>(
    'SELECT grant_id, status, version::text AS version, source_type, source_id, beneficiary_id, owner_type, owner_id, ' +
    'entitlement_key, resource_scope_type, resource_scope_id FROM membership_entitlement_grants ' +
    'WHERE source_type=$1 AND source_id=$2 AND beneficiary_id=$3 ORDER BY grant_id ASC LIMIT 2',
    ['SINGLE_CONTENT_PURCHASE', sourceId, customerId],
  )
  if (grants.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_GRANT_NOT_UNIQUE' }
  }
  const grant = grants.rows[0]
  if (!validId(grant.grant_id) || grant.source_type !== 'SINGLE_CONTENT_PURCHASE' ||
      grant.source_id !== sourceId || grant.beneficiary_id !== customerId ||
      grant.owner_type !== 'CREATOR' || grant.owner_id !== snapshot.creatorId ||
      grant.entitlement_key !== 'content.purchase' || grant.resource_scope_type !== 'CONTENT' ||
      grant.resource_scope_id !== snapshot.contentId ||
      !Number.isSafeInteger(Number(grant.version)) || Number(grant.version) < 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_GRANT_IDENTITY_MISMATCH' }
  }
  if (grant.status === terminalStatus || grant.status === 'EXPIRED' || grant.status === 'REVOKED' || grant.status === 'REFUNDED') {
    return { outcome: 'ALREADY_APPLIED', grantCount: 1 }
  }
  if (!['PENDING', 'ACTIVE', 'SUSPENDED'].includes(grant.status)) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'CONTENT_PURCHASE_GRANT_STATUS_UNSUPPORTED' }
  }
  await transitionEntitlementGrant(membershipPool, {
    grantId: grant.grant_id, expectedVersion: Number(grant.version), status: terminalStatus,
    reason, actorId: null,
    idempotencyKey: idempotencyPrefix + ':' + grant.grant_id,
    correlationId, now,
  })
  return { outcome: 'APPLIED', grantCount: 1 }
}

/**
 * Cross-database saga: finance remains the refund fact authority; membership
 * grants are changed only after an exact full-order-line source mapping.
 * Every grant transition is independently idempotent, so retries resume safely.
 */
export async function reconcileSucceededRefundSourceGrants(
  financePool: W07WebhookPostgresPool,
  membershipPool: W07WebhookPostgresPool,
  refundId: string,
  now = new Date().toISOString(),
): Promise<RefundSourceGrantReconciliationResult> {
  if (!validId(refundId) || !Number.isFinite(Date.parse(now)) || new Date(now).toISOString() !== now) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SOURCE_INPUT_INVALID' }
  }

  const refundResult = await financePool.query<RefundSourceRow & Record<string, unknown>>(
    'SELECT refund_id, order_id, customer_id, payment_id, merchant_id, amount_minor::text AS amount_minor, currency, status ' +
    'FROM refunds WHERE refund_id = $1 AND provider = $2 LIMIT 2',
    [refundId, 'hyperswitch'],
  )
  if (refundResult.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SOURCE_NOT_UNIQUE' }
  }
  const refund = refundResult.rows[0]
  const refundAmount = safeInteger(refund.amount_minor)
  if (refund.status !== 'SUCCEEDED' || !validId(refund.order_id) || !validId(refund.customer_id) ||
      !/^pay_[A-Za-z0-9]{26}$/.test(refund.payment_id) || !validId(refund.merchant_id) ||
      refundAmount === null || refundAmount < 1 || !/^[A-Z]{3}$/.test(refund.currency)) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SOURCE_NOT_SETTLED' }
  }

  const lines = await financePool.query<OrderLineRow & Record<string, unknown>>(
    'SELECT order_line_id, item_type, item_ref, item_version, item_snapshot_json, quantity::text AS quantity, ' +
    'unit_amount_minor::text AS unit_amount_minor, line_subtotal_minor::text AS line_subtotal_minor, ' +
    'line_discount_minor::text AS line_discount_minor, line_tax_minor::text AS line_tax_minor, ' +
    'line_total_minor::text AS line_total_minor ' +
    'FROM order_lines WHERE order_id = $1 ORDER BY order_line_id ASC LIMIT 2',
    [refund.order_id],
  )
  if (lines.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_ORDER_LINE_NOT_UNIQUE' }
  }
  const line = lines.rows[0]
  const quantity = safeInteger(line.quantity)
  const lineAmount = safeInteger(line.line_total_minor)
  if (line.item_type === 'SINGLE_ARTICLE') {
    if (quantity !== 1 || lineAmount === null || lineAmount !== refundAmount) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_NOT_EXACT_CONTENT_LINE' }
    }
    return reconcileSingleArticlePurchaseGrant(
      membershipPool, refund.order_id, refund.customer_id, line, 'REFUNDED',
      'PROVIDER_REFUND_SUCCEEDED:' + refundId,
      'refund-source-grant:' + refundId, 'refund:' + refundId, now,
    )
  }
  if (line.item_type !== 'MEMBERSHIP_PLAN' || !validId(line.order_line_id) ||
      lineAmount === null) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_NOT_EXACT_MEMBERSHIP_LINE' }
  }
  const groupSeatSnapshot = groupSeatPurchaseSnapshot(line, refund.currency)
  if (groupSeatSnapshot === false) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_GROUP_SEAT_SNAPSHOT_INVALID' }
  }
  if (groupSeatSnapshot) {
    if (lineAmount !== refundAmount) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_NOT_EXACT_GROUP_SEAT_LINE' }
    }
    return reconcileGroupSeatPoolFinancialEvent(membershipPool, {
      orderId: refund.order_id,
      orderLineId: line.order_line_id,
      paymentId: refund.payment_id,
      purchaserUserId: refund.customer_id,
      snapshot: groupSeatSnapshot,
      terminal: 'REFUND',
      financialEventId: refundId,
      now,
    })
  }
  if (quantity !== 1 || lineAmount !== refundAmount) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_NOT_EXACT_MEMBERSHIP_LINE' }
  }
  // Gift entitlements are not subscription grants. Their dedicated gift saga owns
  // revocation; do not report a missing subscription as a failed refund.
  if (line.item_snapshot_json) {
    try {
      const snapshot: unknown = JSON.parse(line.item_snapshot_json)
      if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
        const marker = (snapshot as Record<string, unknown>).membershipGift
        if (marker && typeof marker === 'object' && !Array.isArray(marker) &&
            (marker as Record<string, unknown>).version === 1) {
          return { outcome: 'ALREADY_APPLIED', grantCount: 0, reasonCode: 'GIFT_ORDER_OWNED_BY_GIFT_RECONCILER' }
        }
      }
    } catch {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_MEMBERSHIP_SNAPSHOT_INVALID' }
    }
  }

  const snapshotRef = 'commerce-order:' + refund.order_id + ':line:' + line.order_line_id
  const subscriptions = await membershipPool.query<SubscriptionRow & Record<string, unknown>>(
    'SELECT subscription_id, subscriber_id, creator_id FROM membership_subscriptions ' +
    'WHERE entitlement_snapshot_ref = $1 AND subscriber_id = $2 LIMIT 2',
    [snapshotRef, refund.customer_id],
  )
  if (subscriptions.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SUBSCRIPTION_SOURCE_NOT_UNIQUE' }
  }
  const subscription = subscriptions.rows[0]
  if (!validId(subscription.subscription_id) || !validId(subscription.subscriber_id) ||
      !validId(subscription.creator_id) || subscription.subscriber_id !== refund.customer_id) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SUBSCRIPTION_IDENTITY_MISMATCH' }
  }

  const grants = await membershipPool.query<GrantRow & Record<string, unknown>>(
    'SELECT grant_id, status, version::text AS version, source_type, source_id, beneficiary_id, owner_type, owner_id ' +
    'FROM membership_entitlement_grants WHERE source_type = $1 AND source_id = $2 AND beneficiary_id = $3 ' +
    'ORDER BY grant_id ASC LIMIT 101',
    ['SUBSCRIPTION', subscription.subscription_id, subscription.subscriber_id],
  )
  if (grants.rows.length === 0 || grants.rows.length > 100) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'REFUND_SOURCE_GRANTS_MISSING_OR_EXCESSIVE' }
  }

  let changed = 0
  let alreadyTerminal = 0
  for (const grant of grants.rows) {
    if (!validId(grant.grant_id) || grant.source_type !== 'SUBSCRIPTION' ||
        grant.source_id !== subscription.subscription_id || grant.beneficiary_id !== subscription.subscriber_id ||
        grant.owner_type !== 'CREATOR' || grant.owner_id !== subscription.creator_id ||
        !Number.isSafeInteger(Number(grant.version)) || Number(grant.version) < 1) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: changed, reasonCode: 'REFUND_GRANT_SOURCE_IDENTITY_MISMATCH' }
    }
    if (grant.status === 'REFUNDED') {
      alreadyTerminal++
      continue
    }
    if (grant.status === 'EXPIRED' || grant.status === 'REVOKED') {
      alreadyTerminal++
      continue
    }
    if (!['PENDING', 'ACTIVE', 'SUSPENDED'].includes(grant.status)) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: changed, reasonCode: 'REFUND_GRANT_STATUS_UNSUPPORTED' }
    }
    await transitionEntitlementGrant(membershipPool, {
      grantId: grant.grant_id,
      expectedVersion: Number(grant.version),
      status: 'REFUNDED',
      reason: 'PROVIDER_REFUND_SUCCEEDED:' + refundId,
      actorId: null,
      idempotencyKey: 'refund-source-grant:' + refundId + ':' + grant.grant_id,
      correlationId: 'refund:' + refundId,
      now,
    })
    changed++
  }
  return {
    outcome: changed > 0 ? 'APPLIED' : 'ALREADY_APPLIED',
    grantCount: changed + alreadyTerminal,
  }
}

/**
 * A terminal dispute_lost event is treated as a chargeback only when the
 * succeeded payment covers the complete order and maps to one membership line.
 * Open/won/other dispute states never enter this path.
 */
export async function reconcileLostDisputeSourceGrants(
  financePool: W07WebhookPostgresPool,
  membershipPool: W07WebhookPostgresPool,
  paymentId: string,
  merchantId: string,
  disputeAmountMinor: number,
  disputeCurrency: string,
  now = new Date().toISOString(),
): Promise<RefundSourceGrantReconciliationResult> {
  if (!/^pay_[A-Za-z0-9]{26}$/.test(paymentId) || !validId(merchantId) ||
      !Number.isSafeInteger(disputeAmountMinor) || disputeAmountMinor < 1 || !/^[A-Z]{3}$/.test(disputeCurrency) ||
      !Number.isFinite(Date.parse(now)) || new Date(now).toISOString() !== now) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_SOURCE_INPUT_INVALID' }
  }
  const payments = await financePool.query<{
    order_id: string; customer_id: string; merchant_id: string; payment_status: string;
    payment_amount: string | number; payment_currency: string; order_total: string | number; order_currency: string;
  } & Record<string, unknown>>(
    'SELECT p.order_id, p.customer_id, p.merchant_id, p.status AS payment_status, ' +
    'p.amount_minor::text AS payment_amount, p.currency AS payment_currency, ' +
    'o.total_minor::text AS order_total, o.currency AS order_currency ' +
    'FROM payments p INNER JOIN orders o ON o.order_id = p.order_id AND o.customer_id = p.customer_id ' +
    'WHERE p.provider = $1 AND p.payment_id = $2 AND p.merchant_id = $3 LIMIT 2',
    ['hyperswitch', paymentId, merchantId],
  )
  if (payments.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_PAYMENT_NOT_UNIQUE' }
  }
  const payment = payments.rows[0]
  const paymentAmount = safeInteger(payment.payment_amount)
  const orderTotal = safeInteger(payment.order_total)
  if (payment.payment_status !== 'succeeded' || !validId(payment.order_id) ||
      !validId(payment.customer_id) || payment.merchant_id !== merchantId ||
      paymentAmount === null || orderTotal === null || paymentAmount !== orderTotal ||
      paymentAmount !== disputeAmountMinor || payment.payment_currency !== payment.order_currency ||
      payment.payment_currency !== disputeCurrency || !/^[A-Z]{3}$/.test(payment.payment_currency)) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_PAYMENT_NOT_FULL_ORDER' }
  }
  const lines = await financePool.query<OrderLineRow & Record<string, unknown>>(
    'SELECT order_line_id, item_type, item_ref, item_version, item_snapshot_json, ' +
    'quantity::text AS quantity, unit_amount_minor::text AS unit_amount_minor, ' +
    'line_subtotal_minor::text AS line_subtotal_minor, line_discount_minor::text AS line_discount_minor, ' +
    'line_tax_minor::text AS line_tax_minor, line_total_minor::text AS line_total_minor ' +
    'FROM order_lines WHERE order_id = $1 ORDER BY order_line_id ASC LIMIT 2',
    [payment.order_id],
  )
  if (lines.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_ORDER_LINE_NOT_UNIQUE' }
  }
  const line = lines.rows[0]
  if (line.item_type === 'SINGLE_ARTICLE') {
    if (safeInteger(line.quantity) !== 1 || safeInteger(line.line_total_minor) !== orderTotal) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_NOT_EXACT_CONTENT_LINE' }
    }
    return reconcileSingleArticlePurchaseGrant(
      membershipPool, payment.order_id, payment.customer_id, line, 'REVOKED',
      'PROVIDER_DISPUTE_LOST:' + paymentId,
      'dispute-lost-source-grant:' + paymentId, 'dispute-lost:' + paymentId, now,
    )
  }
  if (line.item_type !== 'MEMBERSHIP_PLAN' || !validId(line.order_line_id) ||
      safeInteger(line.line_total_minor) !== orderTotal) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_NOT_EXACT_MEMBERSHIP_LINE' }
  }
  const groupSeatSnapshot = groupSeatPurchaseSnapshot(line, payment.order_currency)
  if (groupSeatSnapshot === false) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_GROUP_SEAT_SNAPSHOT_INVALID' }
  }
  if (groupSeatSnapshot) {
    return reconcileGroupSeatPoolFinancialEvent(membershipPool, {
      orderId: payment.order_id,
      orderLineId: line.order_line_id,
      paymentId,
      purchaserUserId: payment.customer_id,
      snapshot: groupSeatSnapshot,
      terminal: 'LOST_DISPUTE',
      financialEventId: paymentId,
      now,
    })
  }
  if (safeInteger(line.quantity) !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_NOT_EXACT_MEMBERSHIP_LINE' }
  }
  const snapshotRef = 'commerce-order:' + payment.order_id + ':line:' + line.order_line_id
  const subscriptions = await membershipPool.query<SubscriptionRow & Record<string, unknown>>(
    'SELECT subscription_id, subscriber_id, creator_id FROM membership_subscriptions ' +
    'WHERE entitlement_snapshot_ref = $1 AND subscriber_id = $2 LIMIT 2',
    [snapshotRef, payment.customer_id],
  )
  if (subscriptions.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_SUBSCRIPTION_SOURCE_NOT_UNIQUE' }
  }
  const subscription = subscriptions.rows[0]
  if (!validId(subscription.subscription_id) || !validId(subscription.subscriber_id) ||
      !validId(subscription.creator_id) || subscription.subscriber_id !== payment.customer_id) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_SUBSCRIPTION_IDENTITY_MISMATCH' }
  }
  const grants = await membershipPool.query<GrantRow & Record<string, unknown>>(
    'SELECT grant_id, status, version::text AS version, source_type, source_id, beneficiary_id, owner_type, owner_id ' +
    'FROM membership_entitlement_grants WHERE source_type = $1 AND source_id = $2 AND beneficiary_id = $3 ' +
    'ORDER BY grant_id ASC LIMIT 101',
    ['SUBSCRIPTION', subscription.subscription_id, subscription.subscriber_id],
  )
  if (grants.rows.length === 0 || grants.rows.length > 100) {
    return { outcome: 'RECONCILIATION_REQUIRED', grantCount: 0, reasonCode: 'DISPUTE_SOURCE_GRANTS_MISSING_OR_EXCESSIVE' }
  }
  let changed = 0
  let terminal = 0
  for (const grant of grants.rows) {
    if (!validId(grant.grant_id) || grant.source_type !== 'SUBSCRIPTION' ||
        grant.source_id !== subscription.subscription_id || grant.beneficiary_id !== subscription.subscriber_id ||
        grant.owner_type !== 'CREATOR' || grant.owner_id !== subscription.creator_id ||
        !Number.isSafeInteger(Number(grant.version)) || Number(grant.version) < 1) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: changed, reasonCode: 'DISPUTE_GRANT_SOURCE_IDENTITY_MISMATCH' }
    }
    if (grant.status === 'REFUNDED' || grant.status === 'EXPIRED' || grant.status === 'REVOKED') {
      terminal++
      continue
    }
    if (!['PENDING', 'ACTIVE', 'SUSPENDED'].includes(grant.status)) {
      return { outcome: 'RECONCILIATION_REQUIRED', grantCount: changed, reasonCode: 'DISPUTE_GRANT_STATUS_UNSUPPORTED' }
    }
    await transitionEntitlementGrant(membershipPool, {
      grantId: grant.grant_id,
      expectedVersion: Number(grant.version),
      status: 'REVOKED',
      reason: 'PROVIDER_DISPUTE_LOST:' + paymentId,
      actorId: null,
      idempotencyKey: 'dispute-lost-source-grant:' + paymentId + ':' + grant.grant_id,
      correlationId: 'dispute-lost:' + paymentId,
      now,
    })
    changed++
  }
  return { outcome: changed > 0 ? 'APPLIED' : 'ALREADY_APPLIED', grantCount: changed + terminal }
}
