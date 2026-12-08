import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  assignPaidGroupSeat,
  reclaimPaidGroupSeat,
  GroupSeatAssignmentError,
  deriveGroupSeatGrantSourceId,
} from './group-seat-assignment-postgres.js'

const assignInput = {
  groupWorkspaceId: 'org_1',
  membershipId: 'membership_1',
  beneficiaryUserId: 'user_1',
  actorUserId: 'manager_1',
  idempotencyKey: 'assign_membership_1',
  correlationId: 'corr_assign_1',
  now: '2027-01-01T00:00:00.000Z',
}
const seat = {
  seat_id: 'pool_1:1', pool_id: 'pool_1', group_workspace_id: 'org_1',
  creator_id: 'creator_1', plan_id: 'plan_' + 'a'.repeat(64), plan_version: 3,
  effective_at: '2027-01-01T00:00:00.000Z', expires_at: '2027-02-01T00:00:00.000Z',
  pool_state: 'ACTIVE', seat_count: 5, version: 1, w08_membership_id: null, beneficiary_user_id: null,
  entitlement_grant_id: null,
}
function fixture(handler: (sql: string, values: unknown[]) => Record<string, unknown>[] = () => []) {
  const calls: Array<{sql:string;values:unknown[]}> = []
  const client = {
    query: vi.fn(async (sql:string, values:unknown[] = []) => {
      calls.push({sql,values})
      return {rows:handler(sql,values),rowCount:1}
    }),
    release: vi.fn(),
  }
  return {pool:{connect:vi.fn(async()=>client)} as unknown as W07WebhookPostgresPool,calls,client}
}
const activeGrant = (sourceId: string) => ({
  grant_id:'grant_1',status:'ACTIVE',version:1,beneficiary_id:'user_1',
  source_type:'GROUP_SEAT',source_id:sourceId,owner_id:'creator_1',
  entitlement_key:'creator.membership',resource_scope_type:'CREATOR',resource_scope_id:'creator_1',
})

describe('W07 paid group seat assignment and reclaim', () => {
  it('assigns one available paid slot and its GROUP_SEAT grant in the same transaction', async () => {
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',2)
    const f=fixture(sql => {
      if (sql.includes('WHERE s.w08_membership_id=$1')) return []
      if (sql.includes("s.state='AVAILABLE'")) return [seat]
      if (sql.startsWith('INSERT INTO membership_entitlement_grants')) return [activeGrant(sourceId)]
      return []
    })
    await expect(assignPaidGroupSeat(f.pool,assignInput)).resolves.toMatchObject({
      assigned:true,replayed:false,poolId:'pool_1',seatId:'pool_1:1',
    })
    const grantInsert=f.calls.find(c=>c.sql.startsWith('INSERT INTO membership_entitlement_grants'))
    expect(grantInsert?.values).toContain(sourceId)
    expect(f.calls.some(c=>c.sql.includes('membership_entitlement_grant_events'))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("state='ASSIGNED'"))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("'SEAT_ASSIGNED'"))).toBe(true)
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('replays an already assigned active membership without consuming another slot', async () => {
    const assigned={...seat,w08_membership_id:'membership_1',version:2,beneficiary_user_id:'user_1',entitlement_grant_id:'grant_1'}
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',2)
    const f=fixture(sql => {
      if (sql.includes('WHERE s.w08_membership_id=$1')) return [assigned]
      if (sql.startsWith('SELECT grant_id,status,version')) return [activeGrant(sourceId)]
      return []
    })
    await expect(assignPaidGroupSeat(f.pool,assignInput)).resolves.toMatchObject({
      assigned:true,replayed:true,poolId:'pool_1',seatId:'pool_1:1',grantId:'grant_1',
    })
    expect(f.calls.some(c=>c.sql.includes("s.state='AVAILABLE'"))).toBe(false)
    expect(f.calls.some(c=>c.sql.startsWith('INSERT INTO membership_entitlement_grants'))).toBe(false)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('uses a new immutable Grant/source identity when a reclaimed seat is assigned again', async () => {
    const reusedSeat = { ...seat, version: 3 }
    const sourceId = await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',4)
    const f=fixture(sql => {
      if (sql.includes('WHERE s.w08_membership_id=$1')) return []
      if (sql.includes("s.state='AVAILABLE'")) return [reusedSeat]
      if (sql.startsWith('INSERT INTO membership_entitlement_grants')) return [activeGrant(sourceId)]
      return []
    })
    await expect(assignPaidGroupSeat(f.pool,assignInput)).resolves.toMatchObject({
      assigned:true,replayed:false,seatId:'pool_1:1',
    })
    const insert=f.calls.find(c=>c.sql.startsWith('INSERT INTO membership_entitlement_grants'))
    expect(insert?.values).toContain(sourceId)
    expect(insert?.values[0]).not.toBe('grant_' + 'a'.repeat(64))
    expect(f.calls.some(c=>c.sql.includes("state='ASSIGNED'") && c.values.includes(3))).toBe(true)
    expect(await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',2)).not.toBe(sourceId)
  })

  it('fails closed without an available active paid seat', async () => {
    const f=fixture()
    await expect(assignPaidGroupSeat(f.pool,assignInput)).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })

  it('reclaims the assigned seat and revokes the exact source grant atomically', async () => {
    const assigned={...seat,w08_membership_id:'membership_1',version:2,beneficiary_user_id:'user_1',entitlement_grant_id:'grant_1'}
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',2)
    const f=fixture(sql => {
      if (sql.includes("s.state='ASSIGNED'")) return [assigned]
      if (sql.startsWith('SELECT grant_id,status,version')) return [activeGrant(sourceId)]
      return []
    })
    await expect(reclaimPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',membershipId:'membership_1',actorUserId:'manager_1',
      idempotencyKey:'remove_membership_1',correlationId:'corr_remove_1',now:'2027-01-02T00:00:00.000Z',
    })).resolves.toMatchObject({reclaimed:true,replayed:false,poolId:'pool_1',seatId:'pool_1:1',grantId:'grant_1'})
    expect(f.calls.some(c=>c.sql.includes("status='REVOKED'")&&c.sql.includes('membership_entitlement_grants'))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("state='AVAILABLE'")&&c.sql.includes('group_seat_slots'))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("'SEAT_REVOKED'"))).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('does not return a reclaimed seat to an expired pool', async () => {
    const expiredSeat={...seat,pool_state:'EXPIRED',expires_at:'2027-01-01T00:00:00.000Z',
      w08_membership_id:'membership_1',version:2,beneficiary_user_id:'user_1',entitlement_grant_id:'grant_1'}
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_1',2)
    const f=fixture(sql => {
      if (sql.includes("s.state='ASSIGNED'")) return [expiredSeat]
      if (sql.startsWith('SELECT grant_id,status,version')) return [activeGrant(sourceId)]
      return []
    })
    await expect(reclaimPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',membershipId:'membership_1',actorUserId:'manager_1',
      idempotencyKey:'remove_membership_1',correlationId:'corr_remove_1',now:'2027-01-02T00:00:00.000Z',
    })).resolves.toMatchObject({reclaimed:true})
    expect(f.calls.some(c=>c.sql.includes("state='REVOKED'") && c.sql.includes('group_seat_slots'))).toBe(true)
    expect(f.calls.some(c=>c.sql.includes("state='AVAILABLE'") && c.sql.includes('group_seat_slots'))).toBe(false)
  })

  it('treats a repeated reclaim as a no-op and does not mutate another workspace', async () => {
    const f=fixture()
    await expect(reclaimPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',membershipId:'membership_1',actorUserId:'manager_1',
      idempotencyKey:'remove_membership_1',correlationId:'corr_remove_1',now:'2027-01-02T00:00:00.000Z',
    })).resolves.toEqual({reclaimed:false,replayed:true,poolId:null,seatId:null,grantId:null})
    expect(f.calls.some(c=>c.sql.includes('UPDATE membership_entitlement_grants'))).toBe(false)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('rolls back on grant/slot source mismatch', async () => {
    const assigned={...seat,w08_membership_id:'membership_1',version:2,beneficiary_user_id:'user_1',entitlement_grant_id:'grant_1'}
    const f=fixture(sql => {
      if (sql.includes("s.state='ASSIGNED'")) return [assigned]
      if (sql.startsWith('SELECT grant_id,status,version')) return [{...activeGrant('wrong-source'),source_id:'another-seat'}]
      return []
    })
    await expect(reclaimPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',membershipId:'membership_1',actorUserId:'manager_1',
      idempotencyKey:'remove_membership_1',correlationId:'corr_remove_1',now:'2027-01-02T00:00:00.000Z',
    })).rejects.toBeInstanceOf(GroupSeatAssignmentError)
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.calls.some(c=>c.sql.includes("state='AVAILABLE'"))).toBe(false)
  })

  it('rejects invalid scope and timestamp before connecting', async () => {
    const f=fixture()
    await expect(assignPaidGroupSeat(f.pool,{...assignInput,groupWorkspaceId:' bad '}))
      .rejects.toBeInstanceOf(GroupSeatAssignmentError)
    await expect(reclaimPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',membershipId:'membership_1',actorUserId:'manager_1',
      idempotencyKey:'remove_membership_1',correlationId:'corr_remove_1',now:'2027-01-02',
    })).rejects.toBeInstanceOf(GroupSeatAssignmentError)
    expect(f.pool.connect).not.toHaveBeenCalled()
  })
})
