import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

type SeatRow = Readonly<{
  seat_id: string
  pool_id: string
  group_workspace_id: string
  creator_id: string
  plan_id: string
  plan_version: number
  effective_at: string
  expires_at: string
  pool_state: 'ACTIVE' | 'REFUND_PENDING' | 'REFUNDED' | 'EXPIRED' | 'SUSPENDED'
  seat_count: number
  version: number | string
  w08_membership_id: string | null
  beneficiary_user_id: string | null
  entitlement_grant_id: string | null
}>
type GrantRow = Readonly<{
  grant_id: string
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
  version: number
  beneficiary_id: string
  source_type: string
  source_id: string
  owner_id: string
  entitlement_key: string
  resource_scope_type: string
  resource_scope_id: string
}>
export type AssignPaidGroupSeatInput = Readonly<{
  groupWorkspaceId: string
  membershipId: string
  beneficiaryUserId: string
  actorUserId: string
  idempotencyKey: string
  correlationId: string
  now: string
}>
export type AssignPaidGroupSeatResult = Readonly<{
  assigned: boolean
  replayed: boolean
  poolId: string | null
  seatId: string | null
  grantId: string | null
}>
export type ReclaimPaidGroupSeatInput = Readonly<{
  groupWorkspaceId: string
  membershipId: string
  actorUserId: string
  idempotencyKey: string
  correlationId: string
  now: string
}>
export type ReclaimPaidGroupSeatResult = Readonly<{
  reclaimed: boolean
  replayed: boolean
  poolId: string | null
  seatId: string | null
  grantId: string | null
}>
export class GroupSeatAssignmentError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'CONFLICT' | 'INTEGRITY_VIOLATION' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
    this.name = 'GroupSeatAssignmentError'
  }
}
const validId = (v: unknown, max = 256): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && v.trim() === v && !/[\\u0000-\\u001f\\u007f]/.test(v)
const canonicalIso = (v: unknown): v is string =>
  typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v
const digest = async (v: unknown): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(v)))))
    .map(x => x.toString(16).padStart(2, '0')).join('')
function validateBase(i: {groupWorkspaceId:string;membershipId:string;actorUserId:string;idempotencyKey:string;correlationId:string;now:string}): void {
  if (!validId(i.groupWorkspaceId,128) || !validId(i.membershipId,128) || !validId(i.actorUserId) ||
      !validId(i.idempotencyKey) || !validId(i.correlationId) || !canonicalIso(i.now)) {
    throw new GroupSeatAssignmentError('VALIDATION_FAILED',400)
  }
}
const grantColumns = 'grant_id,status,version,beneficiary_id,source_type,source_id,owner_id,entitlement_key,resource_scope_type,resource_scope_id'

function slotVersion(value: number | string): number {
  const version = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(version) || version < 1) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION',503)
  return version
}

export async function deriveGroupSeatGrantSourceId(seatId: string, membershipId: string, assignmentVersion: number): Promise<string> {
  if (!Number.isSafeInteger(assignmentVersion) || assignmentVersion < 2) throw new GroupSeatAssignmentError('VALIDATION_FAILED',400)
  return 'gseat_' + await digest(['GROUP_SEAT_SOURCE',seatId,membershipId,assignmentVersion])
}

/**
 * Assigns one already-paid W07 seat to a W08-confirmed active membership.
 * W01 supplies the membership facts only after W08 authorization and lookup;
 * W07 remains the sole writer of seat inventory and GROUP_SEAT grants.
 */
export async function assignPaidGroupSeat(
  pool: W07WebhookPostgresPool,
  input: AssignPaidGroupSeatInput,
): Promise<AssignPaidGroupSeatResult> {
  validateBase(input)
  if (!validId(input.beneficiaryUserId)) throw new GroupSeatAssignmentError('VALIDATION_FAILED',400)
  const client = await pool.connect()
  let tx = false
  try {
    await client.query('BEGIN'); tx = true
    const prior = await client.query<SeatRow>(
      'SELECT s.seat_id,s.pool_id,p.group_workspace_id,p.creator_id,p.plan_id,p.plan_version,' +
      'p.effective_at::text AS effective_at,p.expires_at::text AS expires_at,p.state AS pool_state,p.seat_count,s.version,' +
      's.w08_membership_id,s.beneficiary_user_id,s.entitlement_grant_id ' +
      'FROM group_seat_slots s JOIN group_seat_pools p ON p.pool_id=s.pool_id ' +
      "WHERE s.w08_membership_id=$1 AND s.state='ASSIGNED' FOR UPDATE OF s,p",
      [input.membershipId],
    )
    if (prior.rows.length > 0) {
      const row = prior.rows[0]!
      const grant = await client.query<GrantRow>('SELECT '+grantColumns+' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',[row.entitlement_grant_id])
      const g = grant.rows[0]
      const expectedSourceId = await deriveGroupSeatGrantSourceId(row.seat_id,input.membershipId,slotVersion(row.version))
      if (prior.rows.length !== 1 || row.group_workspace_id !== input.groupWorkspaceId ||
          row.beneficiary_user_id !== input.beneficiaryUserId || row.pool_state !== 'ACTIVE' || Date.parse(row.effective_at) > Date.parse(input.now) || Date.parse(row.expires_at) <= Date.parse(input.now) || !g || g.status !== 'ACTIVE' ||
          g.source_type !== 'GROUP_SEAT' || g.source_id !== expectedSourceId ||
          g.beneficiary_id !== input.beneficiaryUserId || g.owner_id !== row.creator_id ||
          g.entitlement_key !== 'creator.membership' || g.resource_scope_type !== 'CREATOR' ||
          g.resource_scope_id !== row.creator_id) {
        throw new GroupSeatAssignmentError('CONFLICT',409)
      }
      await client.query('COMMIT'); tx = false
      return {assigned:true,replayed:true,poolId:row.pool_id,seatId:row.seat_id,grantId:g.grant_id}
    }

    const selected = await client.query<SeatRow>(
      'SELECT s.seat_id,s.pool_id,p.group_workspace_id,p.creator_id,p.plan_id,p.plan_version,' +
      'p.effective_at::text AS effective_at,p.expires_at::text AS expires_at,p.state AS pool_state,p.seat_count,s.version,' +
      's.w08_membership_id,s.beneficiary_user_id,s.entitlement_grant_id ' +
      'FROM group_seat_slots s JOIN group_seat_pools p ON p.pool_id=s.pool_id ' +
      "WHERE p.group_workspace_id=$1 AND p.state='ACTIVE' AND p.effective_at<=$2::timestamptz AND p.expires_at>$2::timestamptz AND s.state='AVAILABLE' " +
      'ORDER BY p.expires_at ASC,p.created_at ASC,s.slot_number ASC FOR UPDATE OF p,s SKIP LOCKED LIMIT 1',
      [input.groupWorkspaceId,input.now],
    )
    const seat = selected.rows[0]
    if (!seat) throw new GroupSeatAssignmentError('CONFLICT',409)

    const assignmentVersion = slotVersion(seat.version) + 1
    if (!Number.isSafeInteger(assignmentVersion)) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION',503)
    const grantId = 'grant_' + await digest(['GROUP_SEAT',seat.seat_id,input.membershipId,assignmentVersion])
    const sourceId = await deriveGroupSeatGrantSourceId(seat.seat_id,input.membershipId,assignmentVersion)
    const grantReason = 'paid Group Workspace seat assigned to an active W08 membership'
    const grantIdempotencyKey = 'group-seat-assignment:' + await digest([seat.seat_id,input.membershipId,assignmentVersion])
    const grantImmutable = [
      grantId,input.beneficiaryUserId,input.beneficiaryUserId,'CREATOR',seat.creator_id,'GROUP_SEAT',sourceId,
      seat.plan_id,null,seat.plan_version,'creator.membership','CREATOR',seat.creator_id,
      input.now,seat.expires_at,grantReason,grantIdempotencyKey,input.correlationId,null,null,
    ]
    const grantFingerprint = await digest(['CREATE',grantImmutable,'ACTIVE',null])
    const insertedGrant = await client.query<GrantRow>(
      'INSERT INTO membership_entitlement_grants ' +
      '(grant_id,subject_id,beneficiary_id,owner_type,owner_id,source_type,source_id,plan_id,offer_id,source_version,' +
      'entitlement_key,resource_scope_type,resource_scope_id,effective_at,expires_at,status,grant_reason,revoke_reason,' +
      'version,idempotency_key,correlation_id,granted_by_actor_id,w06_audit_event_id,created_at,updated_at) ' +
      "VALUES ($1,$2,$2,'CREATOR',$3,'GROUP_SEAT',$4,$5,NULL,$6,'creator.membership','CREATOR',$3,$7::timestamptz,$8::timestamptz," +
      "'ACTIVE',$9,NULL,1,$10,$11,NULL,NULL,$7::timestamptz,$7::timestamptz) RETURNING "+grantColumns,
      [grantId,input.beneficiaryUserId,seat.creator_id,sourceId,seat.plan_id,seat.plan_version,input.now,seat.expires_at,
       grantReason,grantIdempotencyKey,input.correlationId],
    )
    if (insertedGrant.rows.length !== 1) throw new GroupSeatAssignmentError('SERVICE_UNAVAILABLE',503)
    await client.query(
      'INSERT INTO membership_entitlement_grant_events ' +
      '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) ' +
      "VALUES ($1,$2,1,NULL,'ACTIVE',$3,$4,$5,$6,$7,$8::timestamptz)",
      ['gev_'+crypto.randomUUID(),grantId,input.actorUserId,grantReason,grantIdempotencyKey,grantFingerprint,input.correlationId,input.now],
    )
    const updated = await client.query(
      "UPDATE group_seat_slots SET state='ASSIGNED',w08_membership_id=$1,beneficiary_user_id=$2,entitlement_grant_id=$3,assigned_at=$4::timestamptz,version=version+1,updated_at=$4::timestamptz WHERE seat_id=$5 AND state='AVAILABLE' AND version=$6",
      [input.membershipId,input.beneficiaryUserId,grantId,input.now,seat.seat_id,seat.version],
    )
    if (updated.rowCount !== 1) throw new GroupSeatAssignmentError('CONFLICT',409)
    await client.query(
      'INSERT INTO group_seat_pool_events (event_id,pool_id,seat_id,event_type,actor_id,beneficiary_user_id,idempotency_key,payload_json,created_at) ' +
      "VALUES ($1,$2,$3,'SEAT_ASSIGNED',$4,$5,$6,$7::jsonb,$8::timestamptz)",
      ['gsp_evt_'+crypto.randomUUID().replaceAll('-',''),seat.pool_id,seat.seat_id,input.actorUserId,input.beneficiaryUserId,
       'seat-assigned:' + await digest([seat.seat_id,assignmentVersion]),JSON.stringify({membershipId:input.membershipId,grantId,requestIdempotencyKey:input.idempotencyKey}),input.now],
    )
    await client.query('COMMIT'); tx = false
    return {assigned:true,replayed:false,poolId:seat.pool_id,seatId:seat.seat_id,grantId}
  } catch (error) {
    if (tx) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatAssignmentError) throw error
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as {code?:unknown}).code ?? '') : ''
    if (code === '23505') throw new GroupSeatAssignmentError('CONFLICT',409)
    throw new GroupSeatAssignmentError('SERVICE_UNAVAILABLE',503)
  } finally { client.release() }
}

/** Reclaims a paid seat before W01 completes an authorized W08 member removal. */
export async function reclaimPaidGroupSeat(
  pool: W07WebhookPostgresPool,
  input: ReclaimPaidGroupSeatInput,
): Promise<ReclaimPaidGroupSeatResult> {
  validateBase(input)
  const client = await pool.connect()
  let tx = false
  try {
    await client.query('BEGIN'); tx = true
    const selected = await client.query<SeatRow>(
      'SELECT s.seat_id,s.pool_id,p.group_workspace_id,p.creator_id,p.plan_id,p.plan_version,' +
      'p.effective_at::text AS effective_at,p.expires_at::text AS expires_at,p.state AS pool_state,p.seat_count,s.version,' +
      's.w08_membership_id,s.beneficiary_user_id,s.entitlement_grant_id ' +
      'FROM group_seat_slots s JOIN group_seat_pools p ON p.pool_id=s.pool_id ' +
      "WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2 AND s.state='ASSIGNED' FOR UPDATE OF s,p",
      [input.groupWorkspaceId,input.membershipId],
    )
    if (selected.rows.length === 0) {
      await client.query('COMMIT'); tx = false
      return {reclaimed:false,replayed:true,poolId:null,seatId:null,grantId:null}
    }
    if (selected.rows.length !== 1) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION',503)
    const seat = selected.rows[0]!
    const grantResult = await client.query<GrantRow>('SELECT '+grantColumns+' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',[seat.entitlement_grant_id])
    const grant = grantResult.rows[0]
    const assignmentVersion = slotVersion(seat.version)
    const expectedSourceId = await deriveGroupSeatGrantSourceId(seat.seat_id,input.membershipId,assignmentVersion)
    if (!grant || grant.status !== 'ACTIVE' || grant.source_type !== 'GROUP_SEAT' ||
        grant.source_id !== expectedSourceId || grant.beneficiary_id !== seat.beneficiary_user_id ||
        grant.owner_id !== seat.creator_id || grant.entitlement_key !== 'creator.membership' ||
        grant.resource_scope_type !== 'CREATOR' || grant.resource_scope_id !== seat.creator_id) {
      throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION',503)
    }
    const revokeReason = 'paid Group Workspace seat reclaimed after authorized membership removal'
    const fingerprint = await digest([grant.grant_id,grant.version,'REVOKED',revokeReason,input.actorUserId,input.correlationId])
    const grantKey = 'group-seat-reclaim:' + await digest([seat.seat_id,input.membershipId,assignmentVersion])
    const grantUpdate = await client.query(
      "UPDATE membership_entitlement_grants SET status='REVOKED',revoke_reason=$1,version=version+1,updated_at=$2::timestamptz WHERE grant_id=$3 AND version=$4 AND status='ACTIVE'",
      [revokeReason,input.now,grant.grant_id,grant.version],
    )
    if (grantUpdate.rowCount !== 1) throw new GroupSeatAssignmentError('CONFLICT',409)
    await client.query(
      'INSERT INTO membership_entitlement_grant_events ' +
      '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) ' +
      "VALUES ($1,$2,$3,'ACTIVE','REVOKED',$4,$5,$6,$7,$8,$9::timestamptz)",
      ['gev_'+crypto.randomUUID(),grant.grant_id,grant.version+1,input.actorUserId,revokeReason,grantKey,fingerprint,input.correlationId,input.now],
    )
    const poolCanReuse = seat.pool_state !== 'EXPIRED' && seat.pool_state !== 'REFUNDED' &&
      Date.parse(seat.expires_at) > Date.parse(input.now)
    const slotUpdate = poolCanReuse
      ? await client.query(
          "UPDATE group_seat_slots SET state='AVAILABLE',w08_membership_id=NULL,beneficiary_user_id=NULL,entitlement_grant_id=NULL,assigned_at=NULL,revoked_at=NULL,version=version+1,updated_at=$1::timestamptz WHERE seat_id=$2 AND state='ASSIGNED' AND version=$3",
          [input.now,seat.seat_id,seat.version],
        )
      : await client.query(
          "UPDATE group_seat_slots SET state='REVOKED',w08_membership_id=NULL,revoked_at=$1::timestamptz,version=version+1,updated_at=$1::timestamptz WHERE seat_id=$2 AND state='ASSIGNED' AND version=$3",
          [input.now,seat.seat_id,seat.version],
        )
    if (slotUpdate.rowCount !== 1) throw new GroupSeatAssignmentError('CONFLICT',409)
    await client.query(
      'INSERT INTO group_seat_pool_events (event_id,pool_id,seat_id,event_type,actor_id,beneficiary_user_id,idempotency_key,payload_json,created_at) ' +
      "VALUES ($1,$2,$3,'SEAT_REVOKED',$4,$5,$6,$7::jsonb,$8::timestamptz)",
      ['gsp_evt_'+crypto.randomUUID().replaceAll('-',''),seat.pool_id,seat.seat_id,input.actorUserId,seat.beneficiary_user_id,
       'seat-reclaimed:' + await digest([seat.seat_id,assignmentVersion]),JSON.stringify({membershipId:input.membershipId,grantId:grant.grant_id,requestIdempotencyKey:input.idempotencyKey}),input.now],
    )
    await client.query('COMMIT'); tx = false
    return {reclaimed:true,replayed:false,poolId:seat.pool_id,seatId:seat.seat_id,grantId:grant.grant_id}
  } catch (error) {
    if (tx) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatAssignmentError) throw error
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as {code?:unknown}).code ?? '') : ''
    if (code === '23505') throw new GroupSeatAssignmentError('CONFLICT',409)
    throw new GroupSeatAssignmentError('SERVICE_UNAVAILABLE',503)
  } finally { client.release() }
}
