import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  assignPaidGroupSeat,
  reclaimPaidGroupSeat,
  transferPaidGroupSeat,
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
function fixture(handler: (sql: string, values: unknown[]) => Record<string, unknown>[] = () => [], rowCount: (sql: string, values: unknown[]) => number = () => 1) {
  const calls: Array<{sql:string;values:unknown[]}> = []
  const client = {
    query: vi.fn(async (sql:string, values:unknown[] = []) => {
      calls.push({sql,values})
      return {rows:handler(sql,values),rowCount:rowCount(sql,values)}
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


  it('transfers the same paid slot and rotates both immutable GROUP_SEAT grants atomically', async () => {
    const assigned={...seat,w08_membership_id:'membership_from',version:2,beneficiary_user_id:'user_from',entitlement_grant_id:'grant_1'}
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_from',2)
    const f=fixture(sql => {
      if (sql.includes("event_type='SEAT_TRANSFERRED'")) return []
      if (sql.includes('WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2')) return [assigned]
      if (sql.includes("s.state='ASSIGNED' AND (s.w08_membership_id=$2")) return []
      if (sql.startsWith('SELECT grant_id,status,version')) return [{...activeGrant(sourceId),beneficiary_id:'user_from'}]
      if (sql.startsWith('INSERT INTO membership_entitlement_grants')) return [{
        ...activeGrant('new-source'),grant_id:'grant_new',beneficiary_id:'user_to',
      }]
      return []
    })
    const result = await transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',actorUserId:'manager_1',idempotencyKey:'transfer_1',
      correlationId:'corr_transfer_1',now:'2027-01-01T12:00:00.000Z',
    })
    expect(result).toMatchObject({
      transferred:true,replayed:false,poolId:'pool_1',seatId:'pool_1:1',fromGrantId:'grant_1',
    })
    expect(result.toGrantId).toMatch(/^grant_[a-f0-9]{64}$/)
    expect(f.calls.some(call=>call.sql.includes("status='REVOKED'") && call.sql.includes('membership_entitlement_grants'))).toBe(true)
    expect(f.calls.filter(call=>call.sql.startsWith('INSERT INTO membership_entitlement_grant_events'))).toHaveLength(2)
    expect(f.calls.some(call=>call.sql.includes("SET w08_membership_id=$1,beneficiary_user_id=$2") &&
      call.values.includes('membership_to') && call.values.includes('user_to'))).toBe(true)
    expect(f.calls.some(call=>call.sql.includes("'SEAT_TRANSFERRED'"))).toBe(true)
    expect(f.calls.some(call=>call.sql.includes("state='AVAILABLE'"))).toBe(false)
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })


  it('rolls back both grant transitions when the locked seat version changes before the slot update', async () => {
    const assigned={...seat,w08_membership_id:'membership_from',version:2,beneficiary_user_id:'user_from',entitlement_grant_id:'grant_1'}
    const sourceId=await deriveGroupSeatGrantSourceId('pool_1:1','membership_from',2)
    const f=fixture(sql => {
      if (sql.includes("event_type='SEAT_TRANSFERRED'")) return []
      if (sql.includes('WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2')) return [assigned]
      if (sql.includes("s.state='ASSIGNED' AND (s.w08_membership_id=$2")) return []
      if (sql.startsWith('SELECT grant_id,status,version')) return [{...activeGrant(sourceId),beneficiary_id:'user_from'}]
      if (sql.startsWith('INSERT INTO membership_entitlement_grants')) return [{
        ...activeGrant('new-source'),grant_id:'grant_new',beneficiary_id:'user_to',
      }]
      return []
    }, sql => sql.startsWith('UPDATE group_seat_slots SET w08_membership_id=') ? 0 : 1)
    await expect(transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',actorUserId:'manager_1',idempotencyKey:'transfer_slot_race',
      correlationId:'corr_transfer_slot_race',now:'2027-01-01T12:00:00.000Z',
    })).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.some(call=>call.sql.includes("status='REVOKED'") && call.sql.includes('membership_entitlement_grants'))).toBe(true)
    expect(f.calls.some(call=>call.sql.startsWith('INSERT INTO membership_entitlement_grants'))).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })


  it('confirms a prior transfer in replay-only mode without requiring the current target beneficiary', async () => {
    const payload={groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',fromGrantId:'grant_old',toGrantId:'grant_new',requestIdempotencyKey:'transfer_recovery'}
    const f=fixture(sql => sql.includes("event_type='SEAT_TRANSFERRED'")
      ? [{pool_id:'pool_1',seat_id:'pool_1:1',actor_id:'manager_1',payload_json:payload}]
      : [])
    await expect(transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:null,replayOnly:true,actorUserId:'manager_1',idempotencyKey:'transfer_recovery',
      correlationId:'corr_transfer_recovery',now:'2027-01-01T12:00:00.000Z',
    })).resolves.toMatchObject({
      transferred:true,replayed:true,seatId:'pool_1:1',toGrantId:'grant_new',
    })
    expect(f.calls.some(call=>call.sql.startsWith('UPDATE') || call.sql.startsWith('INSERT'))).toBe(false)
  })


  it('replays the winner when a concurrent same-key transfer commits while waiting for the source slot', async () => {
    const payload={groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',fromGrantId:'grant_old',toGrantId:'grant_new',requestIdempotencyKey:'transfer_concurrent'}
    let eventReads=0
    const f=fixture(sql => {
      if (sql.includes("event_type='SEAT_TRANSFERRED'")) {
        eventReads += 1
        return eventReads === 1 ? [] : [{
          pool_id:'pool_1',seat_id:'pool_1:1',actor_id:'manager_1',payload_json:payload,
        }]
      }
      if (sql.includes('WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2')) return []
      return []
    })
    await expect(transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',actorUserId:'manager_1',idempotencyKey:'transfer_concurrent',
      correlationId:'corr_transfer_concurrent',now:'2027-01-01T12:00:00.000Z',
    })).resolves.toMatchObject({transferred:true,replayed:true,seatId:'pool_1:1',toGrantId:'grant_new'})
    expect(eventReads).toBe(2)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.calls.some(call=>call.sql.startsWith('UPDATE') || call.sql.startsWith('INSERT'))).toBe(false)
  })

  it('does not create or reclaim anything when replay-only lookup finds no transfer event', async () => {
    const f=fixture()
    await expect(transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:null,replayOnly:true,actorUserId:'manager_1',idempotencyKey:'transfer_not_committed',
      correlationId:'corr_transfer_not_committed',now:'2027-01-01T12:00:00.000Z',
    })).resolves.toMatchObject({
      transferred:false,replayed:false,poolId:null,seatId:null,
    })
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.calls.some(call=>call.sql.startsWith('UPDATE') || call.sql.startsWith('INSERT'))).toBe(false)
  })

  it('replays the exact same transfer and rejects idempotency-key reuse for a different target', async () => {
    const payload={groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',fromGrantId:'grant_old',toGrantId:'grant_new',requestIdempotencyKey:'transfer_1'}
    const f=fixture(sql => sql.includes("event_type='SEAT_TRANSFERRED'")
      ? [{pool_id:'pool_1',seat_id:'pool_1:1',actor_id:'manager_1',payload_json:payload}]
      : [])
    const input={groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',actorUserId:'manager_1',idempotencyKey:'transfer_1',
      correlationId:'corr_transfer_1',now:'2027-01-01T12:00:00.000Z'}
    await expect(transferPaidGroupSeat(f.pool,input)).resolves.toMatchObject({
      transferred:true,replayed:true,seatId:'pool_1:1',toGrantId:'grant_new',
    })
    expect(f.calls.some(call=>call.sql.startsWith('UPDATE') || call.sql.startsWith('INSERT'))).toBe(false)
    const conflict=fixture(sql => sql.includes("event_type='SEAT_TRANSFERRED'")
      ? [{pool_id:'pool_1',seat_id:'pool_1:1',actor_id:'manager_1',payload_json:payload}]
      : [])
    await expect(transferPaidGroupSeat(conflict.pool,{...input,toMembershipId:'membership_other'}))
      .rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(conflict.calls.at(-1)?.sql).toBe('ROLLBACK')
  })

  it('does not transfer a seat to a target that already holds a paid seat in the workspace', async () => {
    const assigned={...seat,w08_membership_id:'membership_from',version:2,beneficiary_user_id:'user_from',entitlement_grant_id:'grant_1'}
    const f=fixture(sql => {
      if (sql.includes("event_type='SEAT_TRANSFERRED'")) return []
      if (sql.includes('WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2')) return [assigned]
      if (sql.includes("s.state='ASSIGNED' AND (s.w08_membership_id=$2")) return [{seat_id:'other_pool:1'}]
      return []
    })
    await expect(transferPaidGroupSeat(f.pool,{
      groupWorkspaceId:'org_1',fromMembershipId:'membership_from',toMembershipId:'membership_to',
      toBeneficiaryUserId:'user_to',actorUserId:'manager_1',idempotencyKey:'transfer_duplicate',
      correlationId:'corr_transfer_duplicate',now:'2027-01-01T12:00:00.000Z',
    })).rejects.toMatchObject({code:'CONFLICT',status:409})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.calls.some(call=>call.sql.startsWith('INSERT INTO membership_entitlement_grants'))).toBe(false)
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
