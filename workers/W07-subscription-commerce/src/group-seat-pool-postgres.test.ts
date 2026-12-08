import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { createPaidGroupSeatPool, GroupSeatPoolStoreError } from './group-seat-pool-postgres.js'

const input = {
  poolId: 'gsp_1', orderId: 'order_1', orderLineId: 'line_1', groupWorkspaceId: 'org_1',
  purchaserUserId: 'buyer_1', creatorId: 'creator_1', planId: 'plan_' + 'a'.repeat(64),
  planVersion: 2, billingInterval: 'MONTHLY' as const, seatCount: 5, currency: 'USD',
  unitAmountMinor: 1200, paymentId: 'pay_123', effectiveAt: '2026-12-08T00:00:00.000Z',
  expiresAt: '2027-01-08T00:00:00.000Z', now: '2026-12-08T00:00:00.000Z',
}
function fixture(handler: (sql: string, values: unknown[]) => Record<string, unknown>[] = () => []) {
  const calls: Array<{sql:string;values:unknown[]}> = []
  const client = { query: vi.fn(async (sql:string, values:unknown[] = []) => {
    calls.push({sql,values})
    return {rows:handler(sql,values),rowCount:1}
  }), release: vi.fn() }
  return { pool: {connect:vi.fn(async()=>client)} as unknown as W07WebhookPostgresPool, calls, client }
}

describe('W07 paid group seat pool persistence', () => {
  it('creates exactly the purchased slots and an immutable purchase event in one transaction', async () => {
    const f=fixture(sql => sql.includes('INSERT INTO group_seat_pools') ? [{pool_id:'gsp_1'}] :
      sql.includes('SELECT count(*)') ? [{count:'5'}] : [])
    await expect(createPaidGroupSeatPool(f.pool,input)).resolves.toEqual({created:true,poolId:'gsp_1',seatCount:5})
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.some(c=>c.sql.includes('generate_series(1,$3)'))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("'PURCHASE_CONFIRMED'"))).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })
  it('replays the exact paid order without duplicating slots or events', async () => {
    const f=fixture(sql => sql.includes('INSERT INTO group_seat_pools') ? [] :
      sql.includes('SELECT pool_id,order_id') ? [{
        pool_id:'gsp_1',order_id:'order_1',order_line_id:'line_1',group_workspace_id:'org_1',
        purchaser_user_id:'buyer_1',creator_id:'creator_1',plan_id:input.planId,plan_version:2,
        billing_interval:'MONTHLY',seat_count:5,currency:'USD',unit_amount_minor:1200,total_amount_minor:6000,
        payment_id:'pay_123',effective_at:input.effectiveAt,expires_at:input.expiresAt,
      }] : [])
    await expect(createPaidGroupSeatPool(f.pool,input)).resolves.toEqual({created:false,poolId:'gsp_1',seatCount:5})
    expect(f.calls.some(c=>c.sql.includes('generate_series'))).toBe(false)
    expect(f.calls.some(c=>c.sql.includes('PURCHASE_CONFIRMED'))).toBe(false)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })
  it('rejects changed workspace or price on replay', async () => {
    const f=fixture(sql => sql.includes('INSERT INTO group_seat_pools') ? [] :
      sql.includes('SELECT pool_id,order_id') ? [{
        pool_id:'gsp_1',order_id:'order_1',order_line_id:'line_1',group_workspace_id:'another_org',
        purchaser_user_id:'buyer_1',creator_id:'creator_1',plan_id:input.planId,plan_version:2,
        billing_interval:'MONTHLY',seat_count:5,currency:'USD',unit_amount_minor:1200,total_amount_minor:6000,
        payment_id:'pay_123',effective_at:input.effectiveAt,expires_at:input.expiresAt,
      }] : [])
    await expect(createPaidGroupSeatPool(f.pool,input)).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })
  it('rejects seat counts outside the bounded contract before database access', async () => {
    const f=fixture()
    await expect(createPaidGroupSeatPool(f.pool,{...input,seatCount:501})).rejects.toBeInstanceOf(GroupSeatPoolStoreError)
    expect(f.calls).toHaveLength(0)
  })
  it('rolls back when slot materialization is incomplete', async () => {
    const f=fixture(sql => sql.includes('INSERT INTO group_seat_pools') ? [{pool_id:'gsp_1'}] :
      sql.includes('SELECT count(*)') ? [{count:'4'}] : [])
    await expect(createPaidGroupSeatPool(f.pool,input)).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE',status:503})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })
})
