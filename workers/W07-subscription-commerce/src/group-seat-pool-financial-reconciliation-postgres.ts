import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { deriveGroupSeatGrantSourceId } from './group-seat-assignment-postgres.js'

export type GroupSeatPoolFinancialReconciliationInput = Readonly<{
  orderId: string
  orderLineId: string
  paymentId: string
  groupWorkspaceId: string
  purchaserUserId: string
  creatorId: string
  planId: string
  planVersion: number
  billingInterval: 'MONTHLY' | 'YEARLY'
  seatCount: number
  currency: string
  unitAmountMinor: number
  lineSubtotalMinor: number
  terminal: 'REFUND' | 'LOST_DISPUTE'
  financialEventId: string
  now: string
}>

export type GroupSeatPoolFinancialReconciliationResult = Readonly<{
  outcome: 'APPLIED' | 'ALREADY_APPLIED' | 'RECONCILIATION_REQUIRED'
  grantCount: number
  seatCount: number
  reasonCode?: string
}>

export class GroupSeatPoolFinancialReconciliationError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'INTEGRITY_VIOLATION' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
    this.name = 'GroupSeatPoolFinancialReconciliationError'
  }
}

type PoolRow = Readonly<{
  pool_id: string
  order_id: string
  order_line_id: string
  group_workspace_id: string
  purchaser_user_id: string
  creator_id: string
  plan_id: string
  plan_version: number | string
  billing_interval: string
  seat_count: number | string
  currency: string
  unit_amount_minor: number | string
  total_amount_minor: number | string
  payment_id: string
  state: 'ACTIVE' | 'REFUND_PENDING' | 'REFUNDED' | 'EXPIRED' | 'SUSPENDED'
}>

type SlotRow = Readonly<{
  seat_id: string
  slot_number: number | string
  state: 'AVAILABLE' | 'ASSIGNED' | 'REVOKED'
  w08_membership_id: string | null
  beneficiary_user_id: string | null
  entitlement_grant_id: string | null
  version: number | string
  revoked_at: string | null
}>

type GrantRow = Readonly<{
  grant_id: string
  beneficiary_id: string
  owner_type: string
  owner_id: string
  source_type: string
  source_id: string
  entitlement_key: string
  resource_scope_type: string
  resource_scope_id: string
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
  version: number | string
}>

const validId = (value: unknown, max = 256): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\x00-\x1f\x7f]/.test(value)

const safeInteger = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isSafeInteger(number) && number >= 0 ? number : null
}

const canonicalIso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value

const sha256 = async (value: unknown): Promise<string> => {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

function validate(input: GroupSeatPoolFinancialReconciliationInput): void {
  const total = input.unitAmountMinor * input.seatCount
  if (!validId(input.orderId) || !validId(input.orderLineId) ||
      !/^pay_[A-Za-z0-9]{26}$/.test(input.paymentId) ||
      !validId(input.groupWorkspaceId, 128) || !validId(input.purchaserUserId) ||
      !validId(input.creatorId) || !/^plan_[a-f0-9]{64}$/.test(input.planId) ||
      !Number.isSafeInteger(input.planVersion) || input.planVersion < 1 ||
      !['MONTHLY', 'YEARLY'].includes(input.billingInterval) ||
      !Number.isSafeInteger(input.seatCount) || input.seatCount < 1 || input.seatCount > 500 ||
      !/^[A-Z]{3}$/.test(input.currency) ||
      !Number.isSafeInteger(input.unitAmountMinor) || input.unitAmountMinor < 1 ||
      !Number.isSafeInteger(total) || total < 1 ||
      !Number.isSafeInteger(input.lineSubtotalMinor) || input.lineSubtotalMinor !== total ||
      !['REFUND', 'LOST_DISPUTE'].includes(input.terminal) ||
      !validId(input.financialEventId) || !canonicalIso(input.now)) {
    throw new GroupSeatPoolFinancialReconciliationError('VALIDATION_FAILED', 400)
  }
}

function integrity(): never {
  throw new GroupSeatPoolFinancialReconciliationError('INTEGRITY_VIOLATION', 500)
}

/**
 * Applies an already verified full-order refund or lost-dispute fact to the
 * exact paid Group Workspace pool. Finance remains the fact authority; W07
 * changes only its own seat inventory and GROUP_SEAT Grants in one transaction.
 * W08 membership rows and W68 ledger facts are never modified here.
 */
export async function reconcilePaidGroupSeatPoolFinancialTerminal(
  pool: W07WebhookPostgresPool,
  input: GroupSeatPoolFinancialReconciliationInput,
): Promise<GroupSeatPoolFinancialReconciliationResult> {
  validate(input)
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true

    const selectedPool = await client.query<PoolRow>(
      'SELECT pool_id,order_id,order_line_id,group_workspace_id,purchaser_user_id,creator_id,' +
      'plan_id,plan_version,billing_interval,seat_count,currency,unit_amount_minor,total_amount_minor,' +
      'payment_id,state FROM group_seat_pools WHERE order_id=$1 AND order_line_id=$2 LIMIT 2 FOR UPDATE',
      [input.orderId, input.orderLineId],
    )
    if (selectedPool.rows.length !== 1) integrity()
    const seatPool = selectedPool.rows[0]!
    if (!validId(seatPool.pool_id) ||
        seatPool.order_id !== input.orderId || seatPool.order_line_id !== input.orderLineId ||
        seatPool.group_workspace_id !== input.groupWorkspaceId ||
        seatPool.purchaser_user_id !== input.purchaserUserId ||
        seatPool.creator_id !== input.creatorId || seatPool.plan_id !== input.planId ||
        safeInteger(seatPool.plan_version) !== input.planVersion ||
        seatPool.billing_interval !== input.billingInterval ||
        safeInteger(seatPool.seat_count) !== input.seatCount ||
        seatPool.currency !== input.currency ||
        safeInteger(seatPool.unit_amount_minor) !== input.unitAmountMinor ||
        safeInteger(seatPool.total_amount_minor) !== input.lineSubtotalMinor ||
        seatPool.payment_id !== input.paymentId ||
        !['ACTIVE', 'REFUND_PENDING', 'REFUNDED', 'EXPIRED', 'SUSPENDED'].includes(seatPool.state)) {
      integrity()
    }

    const slots = await client.query<SlotRow>(
      'SELECT seat_id,slot_number,state,w08_membership_id,beneficiary_user_id,' +
      'entitlement_grant_id,version,CASE WHEN revoked_at IS NULL THEN NULL ELSE ' +
      'to_char(revoked_at AT TIME ZONE \'UTC\',\'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"\') END AS revoked_at FROM group_seat_slots ' +
      'WHERE pool_id=$1 ORDER BY slot_number ASC FOR UPDATE',
      [seatPool.pool_id],
    )
    if (slots.rows.length !== input.seatCount) integrity()

    let grantsTransitioned = 0
    let assignedGrantCount = 0
    let slotsChanged = 0
    const grantTarget = input.terminal === 'REFUND' ? 'REFUNDED' : 'REVOKED'
    const reason = input.terminal === 'REFUND'
      ? 'PROVIDER_REFUND_SUCCEEDED:' + input.financialEventId
      : 'PROVIDER_DISPUTE_LOST:' + input.financialEventId
    const correlationId = (input.terminal === 'REFUND' ? 'refund:' : 'dispute-lost:') + input.financialEventId
    const eventType = input.terminal === 'REFUND' ? 'REFUNDED' : 'SUSPENDED'
    const eventKey = (input.terminal === 'REFUND' ? 'group-seat-refund:' : 'group-seat-dispute-lost:') +
      input.financialEventId

    for (const slot of slots.rows) {
      const slotNumber = safeInteger(slot.slot_number)
      const slotVersion = safeInteger(slot.version)
      if (!validId(slot.seat_id) || slotNumber === null || slotNumber < 1 || slotNumber > input.seatCount ||
          slotVersion === null || slotVersion < 1) integrity()
      if (slot.state === 'ASSIGNED' && slotVersion < 2) integrity()

      if (slot.state === 'AVAILABLE') {
        if (slot.w08_membership_id !== null || slot.beneficiary_user_id !== null ||
            slot.entitlement_grant_id !== null || slot.revoked_at !== null) integrity()
        continue
      }

      if (slot.state === 'ASSIGNED') {
        if (!validId(slot.w08_membership_id) || !validId(slot.beneficiary_user_id) ||
            !validId(slot.entitlement_grant_id) || slot.revoked_at !== null) integrity()
      } else if (slot.state === 'REVOKED') {
        if (slot.w08_membership_id !== null || !canonicalIso(slot.revoked_at)) integrity()
        if (slot.beneficiary_user_id === null && slot.entitlement_grant_id === null) continue
        if (!validId(slot.beneficiary_user_id) || !validId(slot.entitlement_grant_id)) integrity()
      } else {
        integrity()
      }

      assignedGrantCount++
      const foundGrant = await client.query<GrantRow>(
        'SELECT grant_id,beneficiary_id,owner_type,owner_id,source_type,source_id,' +
        'entitlement_key,resource_scope_type,resource_scope_id,status,version ' +
        'FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',
        [slot.entitlement_grant_id],
      )
      if (foundGrant.rows.length !== 1) integrity()
      const grant = foundGrant.rows[0]!
      if (grant.grant_id !== slot.entitlement_grant_id ||
          grant.beneficiary_id !== slot.beneficiary_user_id ||
          grant.owner_type !== 'CREATOR' || grant.owner_id !== input.creatorId ||
          grant.source_type !== 'GROUP_SEAT' ||
          !/^gseat_[a-f0-9]{64}$/.test(grant.source_id) ||
          grant.entitlement_key !== 'creator.membership' ||
          grant.resource_scope_type !== 'CREATOR' || grant.resource_scope_id !== input.creatorId ||
          !Number.isSafeInteger(Number(grant.version)) || Number(grant.version) < 1) {
        integrity()
      }
      if (slot.state === 'ASSIGNED') {
        const expectedSourceId = await deriveGroupSeatGrantSourceId(
          slot.seat_id, slot.w08_membership_id!, slotVersion!,
        )
        if (grant.source_id !== expectedSourceId) integrity()
      } else if (!['EXPIRED', 'REVOKED', 'REFUNDED'].includes(grant.status)) {
        // A reclaimed/expired slot is already terminal. Do not guess the old
        // W08 membership identity from a historical seat row whose membership
        // link has intentionally been cleared.
        integrity()
      }

      if (['PENDING', 'ACTIVE', 'SUSPENDED'].includes(grant.status)) {
        const grantVersion = Number(grant.version)
        const fingerprint = await sha256([
          grant.grant_id, grantVersion, grant.status, grantTarget, reason, null, correlationId,
        ])
        const changed = await client.query<{ grant_id: string }>(
          'UPDATE membership_entitlement_grants SET status=$1,revoke_reason=$2,version=version+1,' +
          'updated_at=$3::timestamptz WHERE grant_id=$4 AND version=$5 ' +
          "AND status IN ('PENDING','ACTIVE','SUSPENDED') RETURNING grant_id",
          [grantTarget, reason, input.now, grant.grant_id, grantVersion],
        )
        if (changed.rows.length !== 1) integrity()
        await client.query(
          'INSERT INTO membership_entitlement_grant_events ' +
          '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,' +
          'request_fingerprint,correlation_id,created_at) ' +
          'VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10::timestamptz)',
          ['gev_' + crypto.randomUUID().replaceAll('-', ''), grant.grant_id, grantVersion + 1,
            grant.status, grantTarget, reason,
            'group-seat-financial:' + input.terminal.toLowerCase() + ':' + input.financialEventId + ':' + grant.grant_id,
            fingerprint, correlationId, input.now],
        )
        grantsTransitioned++
      } else if (!['EXPIRED', 'REVOKED', 'REFUNDED'].includes(grant.status)) {
        integrity()
      }
    }

    const changedSlots = await client.query<{ seat_id: string }>(
      "UPDATE group_seat_slots SET state='REVOKED',w08_membership_id=NULL," +
      'revoked_at=COALESCE(revoked_at,$1::timestamptz),version=version+1,updated_at=$1::timestamptz ' +
      "WHERE pool_id=$2 AND state IN ('AVAILABLE','ASSIGNED') RETURNING seat_id",
      [input.now, seatPool.pool_id],
    )
    slotsChanged = changedSlots.rows.length
    if (slotsChanged > input.seatCount) integrity()

    let poolStateChanged = 0
    if (input.terminal === 'REFUND') {
      const updatedPool = await client.query<{ pool_id: string }>(
        "UPDATE group_seat_pools SET state='REFUNDED',version=version+1,updated_at=$1::timestamptz " +
        "WHERE pool_id=$2 AND state<>'REFUNDED'",
        [input.now, seatPool.pool_id],
      )
      poolStateChanged = updatedPool.rows.length
    } else {
      const updatedPool = await client.query<{ pool_id: string }>(
        "UPDATE group_seat_pools SET state='SUSPENDED',version=version+1,updated_at=$1::timestamptz " +
        "WHERE pool_id=$2 AND state NOT IN ('REFUNDED','EXPIRED','SUSPENDED')",
        [input.now, seatPool.pool_id],
      )
      poolStateChanged = updatedPool.rows.length
    }

    const payload = JSON.stringify({
      financialEventId: input.financialEventId,
      paymentId: input.paymentId,
      seatCount: input.seatCount,
      assignedGrantCount,
      grantsTransitioned,
      seatsRevoked: input.seatCount,
      terminal: input.terminal,
    })
    const insertedEvent = await client.query<{ event_id: string }>(
      'INSERT INTO group_seat_pool_events ' +
      '(event_id,pool_id,event_type,actor_id,payment_id,idempotency_key,payload_json,created_at) ' +
      'VALUES ($1,$2,$3,NULL,$4,$5,$6::jsonb,$7::timestamptz) ' +
      'ON CONFLICT (pool_id,idempotency_key) DO NOTHING RETURNING event_id',
      ['gsp_evt_' + crypto.randomUUID().replaceAll('-', ''), seatPool.pool_id, eventType,
        input.paymentId, eventKey, payload, input.now],
    )
    const event = await client.query<{ event_type: string; payment_id: string | null }>(
      'SELECT event_type,payment_id FROM group_seat_pool_events WHERE pool_id=$1 AND idempotency_key=$2 LIMIT 1',
      [seatPool.pool_id, eventKey],
    )
    if (event.rows.length !== 1 || event.rows[0]?.event_type !== eventType ||
        event.rows[0]?.payment_id !== input.paymentId) integrity()

    await client.query('COMMIT')
    transactionOpen = false
    return {
      outcome: grantsTransitioned > 0 || slotsChanged > 0 || poolStateChanged > 0 || insertedEvent.rows.length > 0
        ? 'APPLIED' : 'ALREADY_APPLIED',
      grantCount: assignedGrantCount,
      seatCount: input.seatCount,
    }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatPoolFinancialReconciliationError) throw error
    throw new GroupSeatPoolFinancialReconciliationError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
