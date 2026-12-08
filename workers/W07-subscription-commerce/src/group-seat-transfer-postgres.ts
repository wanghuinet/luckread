import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { deriveGroupSeatGrantSourceId, GroupSeatAssignmentError } from './group-seat-assignment-postgres.js'

export type TransferPaidGroupSeatInput = Readonly<{
  groupWorkspaceId: string
  fromMembershipId: string
  fromBeneficiaryUserId: string
  toMembershipId: string
  toBeneficiaryUserId: string
  actorUserId: string
  idempotencyKey: string
  correlationId: string
  now: string
}>

export type TransferPaidGroupSeatResult = Readonly<{
  transferred: boolean
  replayed: boolean
  poolId: string
  seatId: string
  revokedGrantId: string
  grantId: string
}>

type PoolSeatRow = Readonly<{
  pool_id: string
  seat_id: string
  group_workspace_id: string
  creator_id: string
  plan_id: string
  plan_version: number | string
  pool_state: 'ACTIVE' | 'REFUND_PENDING' | 'REFUNDED' | 'EXPIRED' | 'SUSPENDED'
  effective_at: string
  expires_at: string
  slot_version: number | string
  w08_membership_id: string
  beneficiary_user_id: string
  entitlement_grant_id: string
}>

type GrantRow = Readonly<{
  grant_id: string
  subject_id: string
  beneficiary_id: string
  owner_type: string
  owner_id: string
  source_type: string
  source_id: string
  plan_id: string | null
  source_version: number | string | null
  entitlement_key: string
  resource_scope_type: string
  resource_scope_id: string
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
  version: number | string
}>

type TransferEventRow = Readonly<{
  pool_id: string
  seat_id: string
  group_workspace_id: string
  beneficiary_user_id: string | null
  payload_json: unknown
}>

type SlotRow = Readonly<{
  seat_id: string
  pool_id: string
  state: 'AVAILABLE' | 'ASSIGNED' | 'REVOKED'
  w08_membership_id: string | null
  beneficiary_user_id: string | null
  entitlement_grant_id: string | null
  version: number | string
}>

type TransferPayload = Readonly<{
  operation: 'GROUP_SEAT_TRANSFER'
  requestHash: string
  fromMembershipId: string
  fromBeneficiaryUserId: string
  toMembershipId: string
  toBeneficiaryUserId: string
  revokedGrantId: string
  grantId: string
  assignmentVersion: number
}>

const validId = (value: unknown, max = 128): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\x00-\x1f\x7f]/.test(value)

const canonicalIso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value

const safeVersion = (value: unknown): number => {
  const version = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
  }
  return version
}

const digest = async (value: unknown): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(JSON.stringify(value)),
  )), byte => byte.toString(16).padStart(2, '0')).join('')

const grantColumns =
  'grant_id,subject_id,beneficiary_id,owner_type,owner_id,source_type,source_id,plan_id,source_version,' +
  'entitlement_key,resource_scope_type,resource_scope_id,status,version'

function validate(input: TransferPaidGroupSeatInput): void {
  if (!validId(input.groupWorkspaceId) ||
      !validId(input.fromMembershipId) || !validId(input.toMembershipId) ||
      input.fromMembershipId === input.toMembershipId ||
      !validId(input.fromBeneficiaryUserId) || !validId(input.toBeneficiaryUserId) ||
      input.fromBeneficiaryUserId === input.toBeneficiaryUserId ||
      !validId(input.actorUserId) || !validId(input.idempotencyKey, 256) ||
      !validId(input.correlationId, 256) || !canonicalIso(input.now)) {
    throw new GroupSeatAssignmentError('VALIDATION_FAILED', 400)
  }
}

function parsePayload(value: unknown): TransferPayload | null {
  let raw = value
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) as unknown } catch { return null }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  if (item.operation !== 'GROUP_SEAT_TRANSFER' ||
      typeof item.requestHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.requestHash) ||
      !validId(item.fromMembershipId) || !validId(item.fromBeneficiaryUserId) ||
      !validId(item.toMembershipId) || !validId(item.toBeneficiaryUserId) ||
      !validId(item.revokedGrantId) || !validId(item.grantId) ||
      !Number.isSafeInteger(item.assignmentVersion) || Number(item.assignmentVersion) < 2) return null
  return item as unknown as TransferPayload
}

async function assertTransferredSlot(
  client: { query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> },
  row: TransferEventRow,
  input: TransferPaidGroupSeatInput,
  requestHash: string,
): Promise<TransferPaidGroupSeatResult> {
  const payload = parsePayload(row.payload_json)
  if (!payload || payload.requestHash !== requestHash ||
      payload.fromMembershipId !== input.fromMembershipId ||
      payload.fromBeneficiaryUserId !== input.fromBeneficiaryUserId ||
      payload.toMembershipId !== input.toMembershipId ||
      payload.toBeneficiaryUserId !== input.toBeneficiaryUserId ||
      row.beneficiary_user_id !== input.toBeneficiaryUserId ||
      row.group_workspace_id !== input.groupWorkspaceId) {
    throw new GroupSeatAssignmentError('CONFLICT', 409)
  }
  const slot = await client.query<SlotRow>(
    'SELECT seat_id,pool_id,state,w08_membership_id,beneficiary_user_id,entitlement_grant_id,version ' +
    'FROM group_seat_slots WHERE seat_id=$1 AND pool_id=$2 FOR UPDATE',
    [row.seat_id, row.pool_id],
  )
  if (slot.rows.length !== 1) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
  const current = slot.rows[0]!
  if (current.state !== 'ASSIGNED' || current.w08_membership_id !== input.toMembershipId ||
      current.beneficiary_user_id !== input.toBeneficiaryUserId ||
      current.entitlement_grant_id !== payload.grantId ||
      safeVersion(current.version) !== payload.assignmentVersion) {
    throw new GroupSeatAssignmentError('CONFLICT', 409)
  }
  const targetGrant = await client.query<GrantRow>(
    'SELECT ' + grantColumns + ' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',
    [payload.grantId],
  )
  const grant = targetGrant.rows[0]
  const expectedSource = await deriveGroupSeatGrantSourceId(
    row.seat_id, input.toMembershipId, payload.assignmentVersion,
  )
  if (targetGrant.rows.length !== 1 || !grant || grant.status !== 'ACTIVE' ||
      grant.beneficiary_id !== input.toBeneficiaryUserId ||
      grant.subject_id !== input.toBeneficiaryUserId ||
      grant.source_type !== 'GROUP_SEAT' || grant.source_id !== expectedSource ||
      grant.owner_type !== 'CREATOR' || grant.entitlement_key !== 'creator.membership' ||
      grant.resource_scope_type !== 'CREATOR' || !validId(grant.owner_id) ||
      grant.resource_scope_id !== grant.owner_id) {
    throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
  }
  return {
    transferred: true,
    replayed: true,
    poolId: row.pool_id,
    seatId: row.seat_id,
    revokedGrantId: payload.revokedGrantId,
    grantId: payload.grantId,
  }
}

/**
 * Moves an existing paid seat between two W08-confirmed active members.
 * W07 changes only its own slot and immutable GROUP_SEAT Grant lifecycle.
 * W01 remains responsible for CASL authorization and W08 membership/version checks.
 */
export async function transferPaidGroupSeat(
  pool: W07WebhookPostgresPool,
  input: TransferPaidGroupSeatInput,
): Promise<TransferPaidGroupSeatResult> {
  validate(input)
  const requestHash = await digest([
    'GROUP_SEAT_TRANSFER', input.groupWorkspaceId, input.fromMembershipId,
    input.fromBeneficiaryUserId, input.toMembershipId, input.toBeneficiaryUserId,
    input.idempotencyKey,
  ])
  const replayKey = 'seat-transfer-in:' + requestHash
  const outKey = 'seat-transfer-out:' + requestHash
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true

    const previous = await client.query<TransferEventRow>(
      'SELECT e.pool_id,e.seat_id,p.group_workspace_id,e.beneficiary_user_id,e.payload_json ' +
      'FROM group_seat_pool_events e JOIN group_seat_pools p ON p.pool_id=e.pool_id ' +
      "WHERE p.group_workspace_id=$1 AND e.idempotency_key=$2 AND e.event_type='SEAT_ASSIGNED' LIMIT 2 FOR UPDATE OF p",
      [input.groupWorkspaceId, replayKey],
    )
    if (previous.rows.length > 1) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
    if (previous.rows.length === 1) {
      const replay = await assertTransferredSlot(client, previous.rows[0]!, input, requestHash)
      await client.query('COMMIT')
      transactionOpen = false
      return replay
    }

    const selected = await client.query<PoolSeatRow>(
      'SELECT p.pool_id,s.seat_id,p.group_workspace_id,p.creator_id,p.plan_id,p.plan_version,' +
      'p.state AS pool_state,p.effective_at::text AS effective_at,p.expires_at::text AS expires_at,' +
      's.version AS slot_version,s.w08_membership_id,s.beneficiary_user_id,s.entitlement_grant_id ' +
      'FROM group_seat_slots s JOIN group_seat_pools p ON p.pool_id=s.pool_id ' +
      "WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2 AND s.state='ASSIGNED' " +
      'ORDER BY p.created_at ASC,s.slot_number ASC FOR UPDATE OF p,s LIMIT 2',
      [input.groupWorkspaceId, input.fromMembershipId],
    )
    if (selected.rows.length !== 1) throw new GroupSeatAssignmentError('CONFLICT', 409)
    const seat = selected.rows[0]!
    if (seat.pool_state !== 'ACTIVE' || !canonicalIso(seat.effective_at) ||
        !canonicalIso(seat.expires_at) || Date.parse(seat.effective_at) > Date.parse(input.now) ||
        Date.parse(seat.expires_at) <= Date.parse(input.now) ||
        seat.w08_membership_id !== input.fromMembershipId ||
        seat.beneficiary_user_id !== input.fromBeneficiaryUserId ||
        !validId(seat.entitlement_grant_id)) {
      throw new GroupSeatAssignmentError('CONFLICT', 409)
    }
    const currentVersion = safeVersion(seat.slot_version)
    const assignmentVersion = currentVersion + 1
    if (!Number.isSafeInteger(assignmentVersion)) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)

    const existingTarget = await client.query<{ seat_id: string }>(
      'SELECT s.seat_id FROM group_seat_slots s JOIN group_seat_pools p ON p.pool_id=s.pool_id ' +
      "WHERE p.group_workspace_id=$1 AND s.w08_membership_id=$2 AND s.state='ASSIGNED' FOR UPDATE OF s,p LIMIT 2",
      [input.groupWorkspaceId, input.toMembershipId],
    )
    if (existingTarget.rows.length > 0) throw new GroupSeatAssignmentError('CONFLICT', 409)

    const fromGrantResult = await client.query<GrantRow>(
      'SELECT ' + grantColumns + ' FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',
      [seat.entitlement_grant_id],
    )
    if (fromGrantResult.rows.length !== 1) throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
    const fromGrant = fromGrantResult.rows[0]!
    const expectedFromSource = await deriveGroupSeatGrantSourceId(
      seat.seat_id, input.fromMembershipId, currentVersion,
    )
    if (fromGrant.status !== 'ACTIVE' ||
        fromGrant.beneficiary_id !== input.fromBeneficiaryUserId ||
        fromGrant.subject_id !== input.fromBeneficiaryUserId ||
        fromGrant.owner_type !== 'CREATOR' || fromGrant.owner_id !== seat.creator_id ||
        fromGrant.source_type !== 'GROUP_SEAT' || fromGrant.source_id !== expectedFromSource ||
        fromGrant.plan_id !== seat.plan_id || safeVersion(fromGrant.source_version) !== safeVersion(seat.plan_version) ||
        fromGrant.entitlement_key !== 'creator.membership' ||
        fromGrant.resource_scope_type !== 'CREATOR' || fromGrant.resource_scope_id !== seat.creator_id) {
      throw new GroupSeatAssignmentError('INTEGRITY_VIOLATION', 503)
    }

    const newGrantId = 'grant_' + await digest(['GROUP_SEAT', seat.seat_id, input.toMembershipId, assignmentVersion])
    const newSourceId = await deriveGroupSeatGrantSourceId(seat.seat_id, input.toMembershipId, assignmentVersion)
    const oldReason = 'paid Group Workspace seat transferred to another active W08 membership'
    const oldGrantVersion = safeVersion(fromGrant.version)
    const oldFingerprint = await digest([
      fromGrant.grant_id, oldGrantVersion, 'REVOKED', oldReason, input.actorUserId, input.correlationId,
    ])
    const oldGrantKey = 'group-seat-transfer-out:' + requestHash
    const revoked = await client.query<{ grant_id: string }>(
      "UPDATE membership_entitlement_grants SET status='REVOKED',revoke_reason=$1,version=version+1,updated_at=$2::timestamptz " +
      "WHERE grant_id=$3 AND version=$4 AND status='ACTIVE' RETURNING grant_id",
      [oldReason, input.now, fromGrant.grant_id, oldGrantVersion],
    )
    if (revoked.rows.length !== 1) throw new GroupSeatAssignmentError('CONFLICT', 409)
    await client.query(
      'INSERT INTO membership_entitlement_grant_events ' +
      '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) ' +
      "VALUES ($1,$2,$3,'ACTIVE','REVOKED',$4,$5,$6,$7,$8,$9::timestamptz)",
      ['gev_' + crypto.randomUUID().replaceAll('-', ''), fromGrant.grant_id, oldGrantVersion + 1,
        input.actorUserId, oldReason, oldGrantKey, oldFingerprint, input.correlationId, input.now],
    )

    const grantReason = 'paid Group Workspace seat transferred from another active W08 membership'
    const grantIdempotencyKey = 'group-seat-transfer-in:' + requestHash
    const grantImmutable = [
      newGrantId, input.toBeneficiaryUserId, input.toBeneficiaryUserId, 'CREATOR', seat.creator_id,
      'GROUP_SEAT', newSourceId, seat.plan_id, null, seat.plan_version, 'creator.membership',
      'CREATOR', seat.creator_id, input.now, seat.expires_at, grantReason, grantIdempotencyKey,
      input.correlationId, null, null,
    ]
    const grantFingerprint = await digest(['CREATE', grantImmutable, 'ACTIVE', null])
    const insertedGrant = await client.query<{ grant_id: string }>(
      'INSERT INTO membership_entitlement_grants ' +
      '(grant_id,subject_id,beneficiary_id,owner_type,owner_id,source_type,source_id,plan_id,offer_id,source_version,' +
      'entitlement_key,resource_scope_type,resource_scope_id,effective_at,expires_at,status,grant_reason,revoke_reason,' +
      'version,idempotency_key,correlation_id,granted_by_actor_id,w06_audit_event_id,created_at,updated_at) ' +
      "VALUES ($1,$2,$2,'CREATOR',$3,'GROUP_SEAT',$4,$5,NULL,$6,'creator.membership','CREATOR',$3,$7::timestamptz,$8::timestamptz," +
      "'ACTIVE',$9,NULL,1,$10,$11,NULL,NULL,$7::timestamptz,$7::timestamptz) RETURNING grant_id",
      [newGrantId, input.toBeneficiaryUserId, seat.creator_id, newSourceId, seat.plan_id,
        seat.plan_version, input.now, seat.expires_at, grantReason, grantIdempotencyKey, input.correlationId],
    )
    if (insertedGrant.rows.length !== 1 || insertedGrant.rows[0]?.grant_id !== newGrantId) {
      throw new GroupSeatAssignmentError('SERVICE_UNAVAILABLE', 503)
    }
    await client.query(
      'INSERT INTO membership_entitlement_grant_events ' +
      '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) ' +
      "VALUES ($1,$2,1,NULL,'ACTIVE',$3,$4,$5,$6,$7,$8::timestamptz)",
      ['gev_' + crypto.randomUUID().replaceAll('-', ''), newGrantId, input.actorUserId, grantReason,
        grantIdempotencyKey, grantFingerprint, input.correlationId, input.now],
    )

    const changed = await client.query<{ seat_id: string }>(
      "UPDATE group_seat_slots SET w08_membership_id=$1,beneficiary_user_id=$2,entitlement_grant_id=$3," +
      'assigned_at=$4::timestamptz,version=version+1,updated_at=$4::timestamptz ' +
      "WHERE seat_id=$5 AND pool_id=$6 AND state='ASSIGNED' AND version=$7 AND " +
      'w08_membership_id=$8 AND beneficiary_user_id=$9 AND entitlement_grant_id=$10 RETURNING seat_id',
      [input.toMembershipId, input.toBeneficiaryUserId, newGrantId, input.now,
        seat.seat_id, seat.pool_id, currentVersion, input.fromMembershipId,
        input.fromBeneficiaryUserId, fromGrant.grant_id],
    )
    if (changed.rows.length !== 1) throw new GroupSeatAssignmentError('CONFLICT', 409)

    const payload: TransferPayload = {
      operation: 'GROUP_SEAT_TRANSFER',
      requestHash,
      fromMembershipId: input.fromMembershipId,
      fromBeneficiaryUserId: input.fromBeneficiaryUserId,
      toMembershipId: input.toMembershipId,
      toBeneficiaryUserId: input.toBeneficiaryUserId,
      revokedGrantId: fromGrant.grant_id,
      grantId: newGrantId,
      assignmentVersion,
    }
    await client.query(
      'INSERT INTO group_seat_pool_events ' +
      '(event_id,pool_id,seat_id,event_type,actor_id,beneficiary_user_id,idempotency_key,payload_json,created_at) ' +
      "VALUES ($1,$2,$3,'SEAT_REVOKED',$4,$5,$6,$7::jsonb,$8::timestamptz)",
      ['gsp_evt_' + crypto.randomUUID().replaceAll('-', ''), seat.pool_id, seat.seat_id,
        input.actorUserId, input.fromBeneficiaryUserId, outKey,
        JSON.stringify({ ...payload, direction: 'OUT' }), input.now],
    )
    await client.query(
      'INSERT INTO group_seat_pool_events ' +
      '(event_id,pool_id,seat_id,event_type,actor_id,beneficiary_user_id,idempotency_key,payload_json,created_at) ' +
      "VALUES ($1,$2,$3,'SEAT_ASSIGNED',$4,$5,$6,$7::jsonb,$8::timestamptz)",
      ['gsp_evt_' + crypto.randomUUID().replaceAll('-', ''), seat.pool_id, seat.seat_id,
        input.actorUserId, input.toBeneficiaryUserId, replayKey,
        JSON.stringify({ ...payload, direction: 'IN' }), input.now],
    )

    await client.query('COMMIT')
    transactionOpen = false
    return {
      transferred: true,
      replayed: false,
      poolId: seat.pool_id,
      seatId: seat.seat_id,
      revokedGrantId: fromGrant.grant_id,
      grantId: newGrantId,
    }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatAssignmentError) throw error
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '') : ''
    if (code === '23505') throw new GroupSeatAssignmentError('CONFLICT', 409)
    throw new GroupSeatAssignmentError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
