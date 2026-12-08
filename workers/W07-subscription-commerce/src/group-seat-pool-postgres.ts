import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type GroupSeatPoolPurchaseInput = Readonly<{
  poolId: string
  orderId: string
  orderLineId: string
  groupWorkspaceId: string
  purchaserUserId: string
  creatorId: string
  planId: string
  planVersion: number
  billingInterval: 'MONTHLY' | 'YEARLY'
  seatCount: number
  currency: string
  unitAmountMinor: number
  paymentId: string
  effectiveAt: string
  expiresAt: string
  now: string
}>
export type GroupSeatPoolPurchaseResult = Readonly<{ created: boolean; poolId: string; seatCount: number }>

export class GroupSeatPoolStoreError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
    this.name = 'GroupSeatPoolStoreError'
  }
}

const validId = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
const canonicalIso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value

function validate(input: GroupSeatPoolPurchaseInput): void {
  if (!validId(input.poolId) || !validId(input.orderId) || !validId(input.orderLineId) ||
      !validId(input.groupWorkspaceId) || !validId(input.purchaserUserId) || !validId(input.creatorId) ||
      !/^plan_[a-f0-9]{64}$/.test(input.planId) || !Number.isSafeInteger(input.planVersion) || input.planVersion < 1 ||
      !['MONTHLY', 'YEARLY'].includes(input.billingInterval) ||
      !Number.isSafeInteger(input.seatCount) || input.seatCount < 1 || input.seatCount > 500 ||
      !/^[A-Z]{3}$/.test(input.currency) ||
      !Number.isSafeInteger(input.unitAmountMinor) || input.unitAmountMinor < 1 ||
      !Number.isSafeInteger(input.unitAmountMinor * input.seatCount) ||
      input.unitAmountMinor * input.seatCount > 9_223_372_036_854_775_807 ||
      !validId(input.paymentId) || !canonicalIso(input.effectiveAt) ||
      !canonicalIso(input.expiresAt) || !canonicalIso(input.now) ||
      Date.parse(input.expiresAt) <= Date.parse(input.effectiveAt)) {
    throw new GroupSeatPoolStoreError('VALIDATION_FAILED', 400)
  }
}

/**
 * Creates the W07 commercial seat inventory only from a verified paid order.
 * It never creates or mutates W08 organization memberships.
 */
export async function createPaidGroupSeatPool(
  pool: W07WebhookPostgresPool,
  input: GroupSeatPoolPurchaseInput,
): Promise<GroupSeatPoolPurchaseResult> {
  validate(input)
  const total = input.unitAmountMinor * input.seatCount
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    const inserted = await client.query<{ pool_id: string }>(
      'INSERT INTO group_seat_pools ' +
      '(pool_id,order_id,order_line_id,group_workspace_id,purchaser_user_id,creator_id,plan_id,plan_version,billing_interval,seat_count,currency,unit_amount_minor,total_amount_minor,payment_id,effective_at,expires_at,state,version,created_at,updated_at) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::timestamptz,$16::timestamptz,'ACTIVE',1,$17::timestamptz,$17::timestamptz) " +
      'ON CONFLICT DO NOTHING RETURNING pool_id',
      [input.poolId,input.orderId,input.orderLineId,input.groupWorkspaceId,input.purchaserUserId,input.creatorId,
       input.planId,input.planVersion,input.billingInterval,input.seatCount,input.currency,input.unitAmountMinor,
       total,input.paymentId,input.effectiveAt,input.expiresAt,input.now],
    )
    if (inserted.rows.length === 0) {
      const existing = await client.query<Record<string, unknown>>(
        'SELECT pool_id,order_id,order_line_id,group_workspace_id,purchaser_user_id,creator_id,plan_id,plan_version,billing_interval,seat_count,currency,unit_amount_minor,total_amount_minor,payment_id,effective_at::text AS effective_at,expires_at::text AS expires_at ' +
        'FROM group_seat_pools WHERE order_id=$1 OR order_line_id=$2 OR payment_id=$3 FOR UPDATE',
        [input.orderId,input.orderLineId,input.paymentId],
      )
      const row = existing.rows[0]
      const matches = existing.rows.length === 1 && row &&
        row.pool_id === input.poolId && row.order_id === input.orderId &&
        row.order_line_id === input.orderLineId && row.group_workspace_id === input.groupWorkspaceId &&
        row.purchaser_user_id === input.purchaserUserId && row.creator_id === input.creatorId &&
        row.plan_id === input.planId && Number(row.plan_version) === input.planVersion &&
        row.billing_interval === input.billingInterval && Number(row.seat_count) === input.seatCount &&
        row.currency === input.currency && Number(row.unit_amount_minor) === input.unitAmountMinor &&
        Number(row.total_amount_minor) === total && row.payment_id === input.paymentId &&
        new Date(String(row.effective_at)).toISOString() === input.effectiveAt &&
        new Date(String(row.expires_at)).toISOString() === input.expiresAt
      if (!matches) throw new GroupSeatPoolStoreError('CONFLICT', 409)
      await client.query('COMMIT')
      transactionOpen = false
      return { created: false, poolId: input.poolId, seatCount: input.seatCount }
    }

    await client.query(
      'INSERT INTO group_seat_slots (seat_id,pool_id,slot_number,state,version,created_at,updated_at) ' +
      "SELECT $1 || ':' || slot::text,$1,slot,'AVAILABLE',1,$2::timestamptz,$2::timestamptz FROM generate_series(1,$3) AS slot",
      [input.poolId,input.now,input.seatCount],
    )
    const count = await client.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM group_seat_slots WHERE pool_id=$1',
      [input.poolId],
    )
    if (Number(count.rows[0]?.count) !== input.seatCount) {
      throw new GroupSeatPoolStoreError('SERVICE_UNAVAILABLE', 503)
    }
    await client.query(
      'INSERT INTO group_seat_pool_events (event_id,pool_id,event_type,actor_id,payment_id,idempotency_key,payload_json,created_at) ' +
      "VALUES ($1,$2,'PURCHASE_CONFIRMED',$3,$4,$5,$6::jsonb,$7::timestamptz)",
      ['gsp_evt_' + crypto.randomUUID().replaceAll('-', ''),input.poolId,input.purchaserUserId,input.paymentId,
       'purchase-confirmed:' + input.orderId,JSON.stringify({orderId:input.orderId,orderLineId:input.orderLineId,seatCount:input.seatCount,totalAmountMinor:total,currency:input.currency}),input.now],
    )
    await client.query('COMMIT')
    transactionOpen = false
    return { created: true, poolId: input.poolId, seatCount: input.seatCount }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatPoolStoreError) throw error
    throw new GroupSeatPoolStoreError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
