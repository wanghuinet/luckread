import { Pool, type PoolClient } from 'pg'

import {
  resolveW01PayloadDatabaseDriver,
  type W01PayloadDatabaseEnvironment,
} from '../payload-database-driver.js'

export type RegistrationLease = Readonly<{
  generation: number
  token: string
  expiresAt: string
}>

export type RegistrationEnvelope = Readonly<{
  id: string
  payloadHash: string
  state: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'
  committedResponse?: string | null
  expiresAt: string
  leaseExpiresAt: string | null
  fencingGeneration: number
  consentRecordId: string | null
  createdAt: string
  retentionExpired: boolean
}>

export type RegistrationReservation = Readonly<{
  reservationId: string
  idempotencyKey: string
  payloadHash: string
  responseDigest: string
  consentRecordId: string
  expiresAt: string
  now: string
  existing: RegistrationEnvelope | null
}>

export type RegistrationCompletion = Readonly<{
  reservationId: string
  consentRecordId: string
  userId: string
  policyVersion: string
  retentionUntil: string
  sourceAuthority: string
  committedResponse: string
  now: string
  lease: RegistrationLease
}>

export interface RegistrationPersistenceStore {
  getExistingEnvelope(idempotencyKey: string): Promise<RegistrationEnvelope | null>
  reserveEnvelope(input: RegistrationReservation): Promise<RegistrationLease>
  claimRecoveryLease(reservationId: string): Promise<RegistrationLease | null>
  renewReservationLease(reservationId: string, lease: RegistrationLease): Promise<RegistrationLease | null>
  releaseReservation(reservationId: string, lease: RegistrationLease): Promise<void>
  completeRegistration(input: RegistrationCompletion): Promise<string | null>
}

const REGISTRATION_SCOPE = 'ACCOUNT_REGISTRATION'
const REGISTRATION_ENDPOINT = 'authRegister'

const pools = new WeakMap<object, Pool>()

function validateHyperdriveConnectionString(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 4096) {
    throw new Error('W01_REGISTRATION_NEON_CONNECTION_STRING_REQUIRED')
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('W01_REGISTRATION_NEON_CONNECTION_STRING_INVALID')
  }
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    parsed.pathname.length < 2
  ) {
    throw new Error('W01_REGISTRATION_NEON_CONNECTION_STRING_INVALID')
  }
  return value
}

function getPool(binding: object, connectionString: string): Pool {
  const cached = pools.get(binding)
  if (cached) return cached
  const pool = new Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
  })
  pool.on('error', (error) => {
    console.error(JSON.stringify({
      event: 'w01.auth.registration.postgres.pool_error',
      errorType: error instanceof Error ? error.name : 'UNKNOWN',
    }))
  })
  pools.set(binding, pool)
  return pool
}

export class RegistrationCommitOutcomeUnknownError extends Error {
  constructor() {
    super('AUTH001_COMMIT_OUTCOME_UNKNOWN')
    this.name = 'RegistrationCommitOutcomeUnknownError'
  }
}

export class RegistrationLeaseLostError extends Error {
  constructor() {
    super('AUTH001_REGISTRATION_LEASE_LOST')
    this.name = 'RegistrationLeaseLostError'
  }
}

async function inTransaction<T>(client: PoolClient, operation: () => Promise<T>): Promise<T> {
  await client.query('BEGIN')
  let result: T
  try {
    result = await operation()
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
    if (
      error && typeof error === 'object' &&
      (error as { message?: unknown }).message === 'AUTH001_FENCING_REJECTED'
    ) {
      throw new RegistrationLeaseLostError()
    }
    throw error
  }

  // A failed COMMIT acknowledgement is not proof that PostgreSQL rolled back.
  // Never issue compensating writes until a fresh connection resolves the outcome.
  try {
    await client.query('COMMIT')
  } catch {
    throw new RegistrationCommitOutcomeUnknownError()
  }
  return result
}

async function setFencingContext(client: PoolClient, lease: RegistrationLease): Promise<void> {
  await client.query(
    "SELECT set_config('luckread.auth001.fencing_generation', $1, true), set_config('luckread.auth001.fencing_token', $2, true)",
    [String(lease.generation), lease.token],
  )
}

function createPostgresRegistrationPersistenceStore(pool: Pool): RegistrationPersistenceStore {
  return {
    async getExistingEnvelope(idempotencyKey) {
      const result = await pool.query<RegistrationEnvelope & Record<string, unknown>>(
        `SELECT
           id,
           payload_hash AS "payloadHash",
           state,
           committed_response AS "committedResponse",
           fencing_generation AS "fencingGeneration",
           to_char(lease_expires_at AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "leaseExpiresAt",
           consent_record_id AS "consentRecordId",
           to_char(created_at AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
           to_char(expires_at AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt",
           expires_at <= clock_timestamp() AS "retentionExpired"
         FROM auth_registration_envelopes
         WHERE idempotency_key = $1 AND scope = $2 AND endpoint = $3
         ORDER BY created_at DESC
         LIMIT 1`,
        [idempotencyKey, REGISTRATION_SCOPE, REGISTRATION_ENDPOINT],
      )
      const row = result.rows[0]
      return row ? { ...row, fencingGeneration: Number(row.fencingGeneration) } : null
    },

    async reserveEnvelope(input) {
      const client = await pool.connect()
      const lease: RegistrationLease = {
        generation: 1,
        token: crypto.randomUUID(),
        expiresAt: '',
      }
      let leaseExpiresAt = ''
      let discardClient = false
      try {
        try {
          await inTransaction(client, async () => {
          if (input.existing?.state === 'IN_PROGRESS') {
            throw new Error('AUTH001_ACTIVE_RESERVATION_CANNOT_BE_REPLACED')
          }
          if (input.existing) {
            const deleted = await client.query(
              `DELETE FROM auth_registration_envelopes
               WHERE id = $1 AND idempotency_key = $2 AND state <> 'IN_PROGRESS'
                 AND expires_at <= clock_timestamp()`,
              [input.existing.id, input.idempotencyKey],
            )
            if (deleted.rowCount !== 1) {
              throw new Error('AUTH001_IDEMPOTENCY_RESERVATION_NOT_EXPIRED')
            }
          }
          await setFencingContext(client, lease)
          const inserted = await client.query(
            `INSERT INTO auth_registration_envelopes (
              id, idempotency_key, active_key, scope, endpoint, payload_hash,
              state, response_digest, committed_response, expires_at,
              consent_record_id, fencing_generation, fencing_token, lease_expires_at,
              updated_at, created_at
            ) VALUES ($1, $2, $2, $3, $4, $5, 'IN_PROGRESS', $6, NULL,
              $7::timestamptz, $8, $9, $10::uuid,
              clock_timestamp() + interval '90 seconds', $11::timestamptz, $11::timestamptz)
             RETURNING to_char(lease_expires_at AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "leaseExpiresAt"`,
            [
              input.reservationId,
              input.idempotencyKey,
              REGISTRATION_SCOPE,
              REGISTRATION_ENDPOINT,
              input.payloadHash,
              input.responseDigest,
              input.expiresAt,
              input.consentRecordId,
              lease.generation,
              lease.token,
              input.now,
            ],
          )
          if (inserted.rowCount !== 1) {
            throw new Error('AUTH001_IDEMPOTENCY_RESERVATION_INCOMPLETE')
          }
          leaseExpiresAt = inserted.rows[0]?.leaseExpiresAt ?? ''
          if (!leaseExpiresAt) throw new Error('AUTH001_LEASE_EXPIRY_UNAVAILABLE')
          })
        } catch (error) {
          if (error instanceof RegistrationCommitOutcomeUnknownError) {
            discardClient = true
            try {
              const observed = await pool.query<{
                id: string
                idempotency_key: string
                payload_hash: string
                response_digest: string
                state: string
                consent_record_id: string | null
                fencing_generation: string | number
                fencing_token: string | null
                lease_expires_at: string | null
              } & Record<string, unknown>>(
                `SELECT id, idempotency_key, payload_hash, response_digest, state,
                   consent_record_id, fencing_generation, fencing_token,
                   to_char(lease_expires_at AT TIME ZONE 'UTC',
                     'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS lease_expires_at
                 FROM auth_registration_envelopes WHERE id = $1 LIMIT 1`,
                [input.reservationId],
              )
              const row = observed.rows[0]
              if (
                row?.id === input.reservationId &&
                row.idempotency_key === input.idempotencyKey &&
                row.payload_hash === input.payloadHash &&
                row.response_digest === input.responseDigest &&
                row.state === 'IN_PROGRESS' &&
                row.consent_record_id === input.consentRecordId &&
                Number(row.fencing_generation) === lease.generation &&
                row.fencing_token === lease.token &&
                typeof row.lease_expires_at === 'string'
              ) {
                return { ...lease, expiresAt: row.lease_expires_at }
              }
            } catch {
              // Keep the outcome unknown; a fresh read failure cannot authorize
              // a replacement reservation or any compensating write.
            }
          }
          throw error
        }
        return { ...lease, expiresAt: leaseExpiresAt }
      } finally {
        client.release(discardClient)
      }
    },

    async claimRecoveryLease(reservationId) {
      const client = await pool.connect()
      let discardClient = false
      try {
        return await inTransaction(client, async () => {
          await client.query("SELECT set_config('luckread.auth001.recovery_claim', '1', true)")
          const token = crypto.randomUUID()
          const result = await client.query<{
            fencingGeneration: number
            fencingToken: string
            leaseExpiresAt: string
          } & Record<string, unknown>>(
            `UPDATE auth_registration_envelopes
             SET fencing_generation = fencing_generation + 1,
                 fencing_token = $2::uuid,
                 lease_expires_at = clock_timestamp() + interval '90 seconds',
                 updated_at = clock_timestamp()
             WHERE id = $1 AND state = 'IN_PROGRESS'
               AND lease_expires_at <= clock_timestamp()
             RETURNING fencing_generation AS "fencingGeneration",
               fencing_token AS "fencingToken",
               to_char(lease_expires_at AT TIME ZONE 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "leaseExpiresAt"`,
            [reservationId, token],
          )
          const row = result.rows[0]
          return row
            ? { generation: Number(row.fencingGeneration), token: row.fencingToken, expiresAt: row.leaseExpiresAt }
            : null
        })
      } catch (error) {
        if (error instanceof RegistrationCommitOutcomeUnknownError) discardClient = true
        throw error
      } finally {
        client.release(discardClient)
      }
    },

    async renewReservationLease(reservationId, lease) {
      const client = await pool.connect()
      let discardClient = false
      try {
        return await inTransaction(client, async () => {
          await setFencingContext(client, lease)
          const result = await client.query<{ leaseExpiresAt: string } & Record<string, unknown>>(
            `UPDATE auth_registration_envelopes
             SET lease_expires_at = clock_timestamp() + interval '90 seconds',
                 updated_at = clock_timestamp()
             WHERE id = $1 AND state = 'IN_PROGRESS'
               AND fencing_generation = $2 AND fencing_token = $3::uuid
               AND lease_expires_at > clock_timestamp()
             RETURNING to_char(lease_expires_at AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "leaseExpiresAt"`,
            [reservationId, lease.generation, lease.token],
          )
          const row = result.rows[0]
          return row ? { ...lease, expiresAt: row.leaseExpiresAt } : null
        })
      } catch (error) {
        if (error instanceof RegistrationCommitOutcomeUnknownError) discardClient = true
        throw error
      } finally {
        client.release(discardClient)
      }
    },

    async releaseReservation(reservationId, lease) {
      const client = await pool.connect()
      let discardClient = false
      try {
        await inTransaction(client, async () => {
          await setFencingContext(client, lease)
          const result = await client.query(
            `UPDATE auth_registration_envelopes
             SET lease_expires_at = clock_timestamp(), updated_at = clock_timestamp()
             WHERE id = $1 AND state = 'IN_PROGRESS'
               AND fencing_generation = $2 AND fencing_token = $3::uuid`,
            [reservationId, lease.generation, lease.token],
          )
          if (result.rowCount !== 1) throw new RegistrationLeaseLostError()
        })
      } catch (error) {
        if (error instanceof RegistrationCommitOutcomeUnknownError) discardClient = true
        throw error
      } finally {
        client.release(discardClient)
      }
    },

    async completeRegistration(input) {
      const client = await pool.connect()
      let discardClient = false
      try {
        try {
          return await inTransaction(client, async () => {
            await setFencingContext(client, input.lease)
            await client.query(
              `INSERT INTO consents (
                id, actor_subject_id, owner_subject_id, resource_id, resource_type,
                purpose, state, policy_version, legal_basis, retention_class,
                retention_until, source_authority
              ) VALUES ($1, $2, $3, $4, 'User', 'ACCOUNT_REGISTRATION', 'GRANTED',
                $5, 'CONSENT', 'LEGAL_AUDIT', $6::timestamptz, $7)
              ON CONFLICT (id) DO NOTHING`,
              [
                input.consentRecordId,
                input.userId,
                input.userId,
                input.userId,
                input.policyVersion,
                input.retentionUntil,
                input.sourceAuthority,
              ],
            )
            const consent = await client.query<{
              actor_subject_id: string
              owner_subject_id: string
              resource_id: string
              policy_version: string
              retention_until: string
              source_authority: string
            } & Record<string, unknown>>(
              `SELECT actor_subject_id, owner_subject_id, resource_id, policy_version,
                 to_char(retention_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS retention_until,
                 source_authority
               FROM consents WHERE id = $1 FOR UPDATE`,
              [input.consentRecordId],
            )
            const consentRow = consent.rows[0]
            if (
              !consentRow ||
              consentRow.actor_subject_id !== input.userId ||
              consentRow.owner_subject_id !== input.userId ||
              consentRow.resource_id !== input.userId ||
              consentRow.policy_version !== input.policyVersion ||
              !Number.isFinite(Date.parse(consentRow.retention_until)) ||
              Date.parse(consentRow.retention_until) !== Date.parse(input.retentionUntil) ||
              consentRow.source_authority !== input.sourceAuthority
            ) throw new Error('AUTH001_CONSENT_RECONCILIATION_CONFLICT')
            const updated = await client.query(
              `UPDATE auth_registration_envelopes
               SET state = 'COMPLETED', committed_response = $1,
                   fencing_token = NULL, lease_expires_at = NULL,
                   updated_at = $2::timestamptz
               WHERE id = $3 AND state = 'IN_PROGRESS'
                 AND fencing_generation = $4 AND fencing_token = $5::uuid
                 AND lease_expires_at > clock_timestamp()`,
              [input.committedResponse, input.now, input.reservationId, input.lease.generation, input.lease.token],
            )
            if (updated.rowCount !== 1) throw new RegistrationLeaseLostError()
            const row = await client.query<{ committed_response: string } & Record<string, unknown>>(
              'SELECT committed_response FROM auth_registration_envelopes WHERE id = $1 LIMIT 1',
              [input.reservationId],
            )
            return row.rows[0]?.committed_response ?? null
          })
        } catch (error) {
          if (!(error instanceof RegistrationCommitOutcomeUnknownError)) throw error
          discardClient = true

          // Resolve on a fresh pooled connection. A matching COMPLETED row proves
          // the transaction committed despite the lost acknowledgement.
          let outcome: Awaited<ReturnType<typeof pool.query>>
          try {
            outcome = await pool.query<{
              state: string
              committed_response: string | null
            } & Record<string, unknown>>(
              'SELECT state, committed_response FROM auth_registration_envelopes WHERE id = $1 LIMIT 1',
              [input.reservationId],
            )
          } catch {
            throw error
          }
          const row = outcome.rows[0] as {
            state?: string
            committed_response?: string | null
          } | undefined
          if (row?.state === 'COMPLETED' && row.committed_response === input.committedResponse) {
            return row.committed_response
          }
          throw error
        }
      } finally {
        client.release(discardClient)
      }
    },
  }
}

export function getW01RegistrationPersistenceStore(
  env: W01PayloadDatabaseEnvironment,
): RegistrationPersistenceStore {
  const selection = resolveW01PayloadDatabaseDriver(env)
  const binding = env.HYPERDRIVE
  if (!binding || typeof binding !== 'object') {
    throw new Error('W01_NEON_HYPERDRIVE_BINDING_MISSING')
  }
  return createPostgresRegistrationPersistenceStore(
    getPool(binding, validateHyperdriveConnectionString(selection.connectionString)),
  )
}

export async function closeW01RegistrationPostgresRuntimeForTest(
  binding: object,
): Promise<void> {
  const pool = pools.get(binding)
  if (!pool) return
  pools.delete(binding)
  await pool.end()
}
