import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { deriveGroupSeatGrantSourceId } from './group-seat-assignment-postgres.js'

type ExpiringPool = Readonly<{ pool_id: string; expires_at: string }>
type AssignedSlot = Readonly<{
  seat_id: string
  w08_membership_id: string
  version: number | string
  beneficiary_user_id: string
  entitlement_grant_id: string
}>
type GrantRow = Readonly<{
  grant_id: string
  beneficiary_id: string
  source_type: string
  source_id: string
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED' | 'REFUNDED'
  version: number
}>

export type ExpireGroupSeatPoolsResult = Readonly<{
  poolsExpired: number
  seatsRevoked: number
  grantsExpired: number
}>

export class GroupSeatPoolLifecycleError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'INTEGRITY_VIOLATION' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
    this.name = 'GroupSeatPoolLifecycleError'
  }
}

const canonicalIso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value

const sha256 = async (value: unknown): Promise<string> => {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Expires paid group-seat inventory from W07's own PostgreSQL database.
 * Assigned GROUP_SEAT grants are expired with their immutable grant events in
 * the same transaction; W08 memberships are deliberately not mutated here.
 * A later W08 membership cleanup is a separate authorized operation.
 */
export async function expirePaidGroupSeatPools(
  pool: W07WebhookPostgresPool,
  input: Readonly<{ now: string; limit?: number }>,
): Promise<ExpireGroupSeatPoolsResult> {
  const limit = input.limit ?? 50
  if (!canonicalIso(input.now) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new GroupSeatPoolLifecycleError('VALIDATION_FAILED', 400)
  }

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    const due = await client.query<ExpiringPool>(
      "SELECT pool_id, to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS expires_at " +
      "FROM group_seat_pools WHERE state='ACTIVE' AND expires_at <= $1::timestamptz " +
      'ORDER BY expires_at ASC, pool_id ASC LIMIT $2 FOR UPDATE SKIP LOCKED',
      [input.now, limit],
    )

    let seatsRevoked = 0
    let grantsExpired = 0
    for (const seatPool of due.rows) {
      const assigned = await client.query<AssignedSlot>(
        "SELECT seat_id, w08_membership_id, version, beneficiary_user_id, entitlement_grant_id FROM group_seat_slots " +
        "WHERE pool_id=$1 AND state='ASSIGNED' ORDER BY slot_number ASC FOR UPDATE",
        [seatPool.pool_id],
      )
      for (const seat of assigned.rows) {
        if (!seat.seat_id || !seat.w08_membership_id || !seat.beneficiary_user_id || !seat.entitlement_grant_id) {
          throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
        }
        const found = await client.query<GrantRow>(
          'SELECT grant_id, beneficiary_id, source_type, source_id, status, version ' +
          'FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE',
          [seat.entitlement_grant_id],
        )
        const grant = found.rows[0]
        const assignmentVersion = typeof seat.version === 'number' ? seat.version : Number(seat.version)
        if (!Number.isSafeInteger(assignmentVersion) || assignmentVersion < 2) throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
        const expectedSourceId = await deriveGroupSeatGrantSourceId(seat.seat_id, seat.w08_membership_id, assignmentVersion)
        if (!grant || grant.grant_id !== seat.entitlement_grant_id ||
            grant.beneficiary_id !== seat.beneficiary_user_id ||
            grant.source_type !== 'GROUP_SEAT' || grant.source_id !== expectedSourceId) {
          throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
        }
        if (['PENDING', 'ACTIVE', 'SUSPENDED'].includes(grant.status)) {
          const reason = 'group seat pool expired'
          const correlationId = 'group-seat-pool:' + seatPool.pool_id
          const idempotencyKey = 'group-seat-expired:' + await sha256([seat.seat_id,assignmentVersion])
          const fingerprint = await sha256([grant.grant_id, grant.version, 'EXPIRED', reason, null, correlationId])
          const changed = await client.query<{ grant_id: string }>(
            "UPDATE membership_entitlement_grants SET status='EXPIRED', revoke_reason=NULL, " +
            'version=version+1, updated_at=$1::timestamptz WHERE grant_id=$2 AND version=$3 ' +
            "AND status IN ('PENDING','ACTIVE','SUSPENDED') RETURNING grant_id",
            [input.now, grant.grant_id, grant.version],
          )
          if (changed.rows.length !== 1) throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
          await client.query(
            'INSERT INTO membership_entitlement_grant_events ' +
            '(event_id,grant_id,grant_version,from_status,to_status,actor_id,reason,idempotency_key,request_fingerprint,correlation_id,created_at) ' +
            'VALUES ($1,$2,$3,$4,\'EXPIRED\',NULL,$5,$6,$7,$8,$9::timestamptz)',
            ['gev_' + crypto.randomUUID().replaceAll('-', ''), grant.grant_id, grant.version + 1,
              grant.status, reason, idempotencyKey, fingerprint, correlationId, input.now],
          )
          grantsExpired += 1
        } else if (grant.status !== 'EXPIRED' && grant.status !== 'REVOKED' && grant.status !== 'REFUNDED') {
          throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
        }
      }

      const revoked = await client.query<{ seat_id: string }>(
        "UPDATE group_seat_slots SET state='REVOKED', w08_membership_id=NULL, revoked_at=$1::timestamptz, " +
        'version=version+1, updated_at=$1::timestamptz WHERE pool_id=$2 AND state IN (\'AVAILABLE\',\'ASSIGNED\') ' +
        'RETURNING seat_id',
        [input.now, seatPool.pool_id],
      )
      seatsRevoked += revoked.rows.length

      await client.query(
        'INSERT INTO group_seat_pool_events ' +
        '(event_id,pool_id,event_type,actor_id,payment_id,idempotency_key,payload_json,created_at) ' +
        "SELECT $1,$2,'EXPIRED',NULL,payment_id,$3,$4::jsonb,$5::timestamptz " +
        'FROM group_seat_pools WHERE pool_id=$2',
        ['gsp_evt_' + crypto.randomUUID().replaceAll('-', ''), seatPool.pool_id,
          'pool-expired:' + seatPool.pool_id,
          JSON.stringify({ expiredAt: input.now, revokedSeatCount: revoked.rows.length }), input.now],
      )
      const updated = await client.query<{ pool_id: string }>(
        "UPDATE group_seat_pools SET state='EXPIRED',version=version+1,updated_at=$1::timestamptz " +
        "WHERE pool_id=$2 AND state='ACTIVE' AND expires_at <= $1::timestamptz RETURNING pool_id",
        [input.now, seatPool.pool_id],
      )
      if (updated.rows.length !== 1) throw new GroupSeatPoolLifecycleError('INTEGRITY_VIOLATION', 500)
    }

    await client.query('COMMIT')
    transactionOpen = false
    return { poolsExpired: due.rows.length, seatsRevoked, grantsExpired }
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof GroupSeatPoolLifecycleError) throw error
    throw new GroupSeatPoolLifecycleError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
