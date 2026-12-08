import { describe, expect, it } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  reconcilePaidGroupSeatPoolFinancialTerminal,
  type GroupSeatPoolFinancialReconciliationInput,
} from './group-seat-pool-financial-reconciliation-postgres.js'
import { deriveGroupSeatGrantSourceId } from './group-seat-assignment-postgres.js'

const now = '2026-12-08T12:00:00.000Z'
const refundId = 'ref_' + 'r'.repeat(26)
const paymentId = 'pay_' + 'p'.repeat(26)
const creatorId = 'creator_1'
const beneficiaryId = 'member_1'
const membershipId = 'membership_1'

const input = (overrides: Partial<GroupSeatPoolFinancialReconciliationInput> = {}): GroupSeatPoolFinancialReconciliationInput => ({
  orderId: 'order_1',
  orderLineId: 'line_1',
  paymentId,
  groupWorkspaceId: 'org_1',
  purchaserUserId: 'buyer_1',
  creatorId,
  planId: 'plan_' + 'a'.repeat(64),
  planVersion: 2,
  billingInterval: 'MONTHLY',
  seatCount: 3,
  currency: 'USD',
  unitAmountMinor: 100,
  lineSubtotalMinor: 300,
  terminal: 'REFUND',
  financialEventId: refundId,
  now,
  ...overrides,
})

async function fixture(options: {
  poolState?: 'ACTIVE' | 'REFUND_PENDING' | 'REFUNDED' | 'EXPIRED' | 'SUSPENDED'
  assignedState?: 'ASSIGNED' | 'REVOKED'
  grantStatus?: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
  existingRefundEvent?: boolean
} = {}) {
  const sourceId = await deriveGroupSeatGrantSourceId('gsp_1:1', membershipId, 2)
  const seatPool = {
    pool_id: 'gsp_1',
    order_id: 'order_1',
    order_line_id: 'line_1',
    group_workspace_id: 'org_1',
    purchaser_user_id: 'buyer_1',
    creator_id: creatorId,
    plan_id: 'plan_' + 'a'.repeat(64),
    plan_version: 2,
    billing_interval: 'MONTHLY',
    seat_count: 3,
    currency: 'USD',
    unit_amount_minor: 100,
    total_amount_minor: 300,
    payment_id: paymentId,
    state: options.poolState ?? 'ACTIVE',
  }
  const assignedState = options.assignedState ?? 'ASSIGNED'
  const poolAlreadyClosed = options.poolState === 'REFUNDED' || options.poolState === 'EXPIRED' || options.poolState === 'SUSPENDED'
  const grant = {
    grant_id: 'grant_1',
    beneficiary_id: beneficiaryId,
    owner_type: 'CREATOR',
    owner_id: creatorId,
    source_type: 'GROUP_SEAT',
    source_id: sourceId,
    entitlement_key: 'creator.membership',
    resource_scope_type: 'CREATOR',
    resource_scope_id: creatorId,
    status: options.grantStatus ?? 'ACTIVE',
    version: 2,
  }
  const slots = [
    {
      seat_id: 'gsp_1:1', slot_number: 1, state: assignedState,
      w08_membership_id: assignedState === 'ASSIGNED' ? membershipId : null,
      beneficiary_user_id: beneficiaryId, entitlement_grant_id: grant.grant_id,
      version: assignedState === 'ASSIGNED' ? 2 : 3,
      revoked_at: assignedState === 'REVOKED' ? now : null,
    },
    { seat_id: 'gsp_1:2', slot_number: 2, state: poolAlreadyClosed ? 'REVOKED' : 'AVAILABLE', w08_membership_id: null,
      beneficiary_user_id: null, entitlement_grant_id: null, version: poolAlreadyClosed ? 2 : 1, revoked_at: poolAlreadyClosed ? now : null },
    { seat_id: 'gsp_1:3', slot_number: 3, state: poolAlreadyClosed ? 'REVOKED' : 'AVAILABLE', w08_membership_id: null,
      beneficiary_user_id: null, entitlement_grant_id: null, version: poolAlreadyClosed ? 2 : 1, revoked_at: poolAlreadyClosed ? now : null },
  ]
  const events = new Map<string, { event_type: string; payment_id: string }>()
  if (options.existingRefundEvent) {
    events.set('group-seat-refund:' + refundId, { event_type: 'REFUNDED', payment_id: paymentId })
  }
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const client = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 }
      if (sql.includes('FROM group_seat_pools WHERE order_id')) return { rows: [seatPool], rowCount: 1 }
      if (sql.includes('FROM group_seat_slots')) return { rows: slots, rowCount: slots.length }
      if (sql.includes('FROM membership_entitlement_grants WHERE grant_id')) return { rows: [grant], rowCount: 1 }
      if (sql.includes('UPDATE membership_entitlement_grants SET status=')) {
        grant.status = String(values[0]) as typeof grant.status
        grant.version += 1
        return { rows: [{ grant_id: grant.grant_id }], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO membership_entitlement_grant_events')) return { rows: [], rowCount: 1 }
      if (sql.includes('UPDATE group_seat_slots SET state=')) {
        const changed = slots.filter(slot => slot.state === 'AVAILABLE' || slot.state === 'ASSIGNED')
        for (const slot of changed) {
          slot.state = 'REVOKED'
          slot.w08_membership_id = null
          slot.revoked_at = now
          slot.version += 1
        }
        return { rows: changed.map(slot => ({ seat_id: slot.seat_id })), rowCount: changed.length }
      }
      if (sql.includes("UPDATE group_seat_pools SET state='REFUNDED'")) {
        if (seatPool.state === 'REFUNDED') return { rows: [], rowCount: 0 }
        seatPool.state = 'REFUNDED'
        return { rows: [{ pool_id: seatPool.pool_id }], rowCount: 1 }
      }
      if (sql.includes("UPDATE group_seat_pools SET state='SUSPENDED'")) {
        if (seatPool.state === 'REFUNDED' || seatPool.state === 'EXPIRED' || seatPool.state === 'SUSPENDED') {
          return { rows: [], rowCount: 0 }
        }
        seatPool.state = 'SUSPENDED'
        return { rows: [{ pool_id: seatPool.pool_id }], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO group_seat_pool_events')) {
        const key = String(values[4])
        if (events.has(key)) return { rows: [], rowCount: 0 }
        events.set(key, { event_type: String(values[2]), payment_id: String(values[3]) })
        return { rows: [{ event_id: values[0] }], rowCount: 1 }
      }
      if (sql.includes('FROM group_seat_pool_events WHERE pool_id')) {
        const event = events.get(String(values[1]))
        return { rows: event ? [event] : [], rowCount: event ? 1 : 0 }
      }
      throw new Error('Unexpected SQL: ' + sql)
    },
    release() {},
  }
  const pool = {
    async connect() { return client },
  } as unknown as W07WebhookPostgresPool
  return { pool, calls, seatPool, slots, grant, events }
}

describe('W07 Group Workspace seat refund/dispute closeout', () => {
  it('refunds exact assigned grants and revokes every slot atomically', async () => {
    const f = await fixture()
    const result = await reconcilePaidGroupSeatPoolFinancialTerminal(f.pool, input())
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 1, seatCount: 3 })
    expect(f.grant.status).toBe('REFUNDED')
    expect(f.seatPool.state).toBe('REFUNDED')
    expect(f.slots.every(slot => slot.state === 'REVOKED')).toBe(true)
    expect(f.events.get('group-seat-refund:' + refundId)?.event_type).toBe('REFUNDED')
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.calls.some(call => call.sql.includes('organization_memberships'))).toBe(false)
  })

  it('revokes exact grants and suspends the pool after a lost full-order dispute', async () => {
    const f = await fixture()
    const result = await reconcilePaidGroupSeatPoolFinancialTerminal(f.pool, input({
      terminal: 'LOST_DISPUTE', financialEventId: paymentId,
    }))
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 1, seatCount: 3 })
    expect(f.grant.status).toBe('REVOKED')
    expect(f.seatPool.state).toBe('SUSPENDED')
    expect(f.slots.every(slot => slot.state === 'REVOKED')).toBe(true)
    expect(f.events.get('group-seat-dispute-lost:' + paymentId)?.event_type).toBe('SUSPENDED')
  })

  it('returns ALREADY_APPLIED on replay after all seats and grants are terminal', async () => {
    const f = await fixture({
      poolState: 'REFUNDED', assignedState: 'REVOKED', grantStatus: 'REFUNDED',
      existingRefundEvent: true,
    })
    const result = await reconcilePaidGroupSeatPoolFinancialTerminal(f.pool, input())
    expect(result).toEqual({ outcome: 'ALREADY_APPLIED', grantCount: 1, seatCount: 3 })
    expect(f.calls.some(call => call.sql.includes('UPDATE membership_entitlement_grants'))).toBe(false)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('rolls back without revoking anything when the stored payment does not match the pool', async () => {
    const f = await fixture()
    await expect(reconcilePaidGroupSeatPoolFinancialTerminal(f.pool, input({
      paymentId: 'pay_' + 'z'.repeat(26),
    }))).rejects.toMatchObject({ code: 'INTEGRITY_VIOLATION' })
    expect(f.grant.status).toBe('ACTIVE')
    expect(f.slots[0]?.state).toBe('ASSIGNED')
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.calls.some(call => call.sql.includes('UPDATE membership_entitlement_grants'))).toBe(false)
  })

  it('does not reactivate already expired or removed seat grants', async () => {
    const f = await fixture({
      poolState: 'EXPIRED', assignedState: 'REVOKED', grantStatus: 'EXPIRED',
    })
    const result = await reconcilePaidGroupSeatPoolFinancialTerminal(f.pool, input())
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 1, seatCount: 3 })
    expect(f.grant.status).toBe('EXPIRED')
    expect(f.seatPool.state).toBe('REFUNDED')
    expect(f.slots.every(slot => slot.state === 'REVOKED')).toBe(true)
  })
})
