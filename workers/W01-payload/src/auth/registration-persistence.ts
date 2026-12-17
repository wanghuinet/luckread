import { Pool, type PoolClient } from 'pg'

import {
  resolveW01PayloadDatabaseDriver,
  type W01PayloadDatabaseEnvironment,
} from '../payload-database-driver.js'

export type RegistrationEnvelope = Readonly<{
  id: string
  payloadHash: string
  state: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'
  committedResponse?: string | null
  expiresAt: string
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
}>

export interface RegistrationPersistenceStore {
  getExistingEnvelope(idempotencyKey: string): Promise<RegistrationEnvelope | null>
  reserveEnvelope(input: RegistrationReservation): Promise<void>
  releaseReservation(reservationId: string): Promise<void>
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

async function inTransaction<T>(client: PoolClient, operation: () => Promise<T>): Promise<T> {
  await client.query('BEGIN')
  let result: T
  try {
    result = await operation()
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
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

function createPostgresRegistrationPersistenceStore(pool: Pool): RegistrationPersistenceStore {
  return {
    async getExistingEnvelope(idempotencyKey) {
      const result = await pool.query<RegistrationEnvelope & Record<string, unknown>>(
        `SELECT
           id,
           payload_hash AS "payloadHash",
           state,
           committed_response AS "committedResponse",
           to_char(expires_at AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "expiresAt"
         FROM auth_registration_envelopes
         WHERE idempotency_key = $1 AND scope = $2 AND endpoint = $3
         ORDER BY created_at DESC
         LIMIT 1`,
        [idempotencyKey, REGISTRATION_SCOPE, REGISTRATION_ENDPOINT],
      )
      return result.rows[0] ?? null
    },

    async reserveEnvelope(input) {
      const client = await pool.connect()
      try {
        await inTransaction(client, async () => {
          if (input.existing && Date.parse(input.existing.expiresAt) <= Date.parse(input.now)) {
            const deleted = await client.query(
              `DELETE FROM auth_registration_envelopes
               WHERE id = $1 AND active_key = $2 AND expires_at <= $3::timestamptz`,
              [input.existing.id, input.idempotencyKey, input.now],
            )
            if (deleted.rowCount !== 1) {
              throw new Error('AUTH001_IDEMPOTENCY_RESERVATION_INCOMPLETE')
            }
          }
          const inserted = await client.query(
            `INSERT INTO auth_registration_envelopes (
              id, idempotency_key, active_key, scope, endpoint, payload_hash,
              state, response_digest, committed_response, expires_at,
              consent_record_id, updated_at, created_at
            ) VALUES ($1, $2, $2, $3, $4, $5, 'IN_PROGRESS', $6, NULL,
              $7::timestamptz, $8, $9::timestamptz, $9::timestamptz)`,
            [
              input.reservationId,
              input.idempotencyKey,
              REGISTRATION_SCOPE,
              REGISTRATION_ENDPOINT,
              input.payloadHash,
              input.responseDigest,
              input.expiresAt,
              input.consentRecordId,
              input.now,
            ],
          )
          if (inserted.rowCount !== 1) {
            throw new Error('AUTH001_IDEMPOTENCY_RESERVATION_INCOMPLETE')
          }
        })
      } finally {
        client.release()
      }
    },

    async releaseReservation(reservationId) {
      await pool.query(
        `DELETE FROM auth_registration_envelopes
         WHERE id = $1 AND state = 'IN_PROGRESS'`,
        [reservationId],
      )
    },

    async completeRegistration(input) {
      const client = await pool.connect()
      let discardClient = false
      try {
        try {
          return await inTransaction(client, async () => {
            await client.query(
              `INSERT INTO consents (
                id, actor_subject_id, owner_subject_id, resource_id, resource_type,
                purpose, state, policy_version, legal_basis, retention_class,
                retention_until, source_authority
              ) VALUES ($1, $2, $3, $4, 'User', 'ACCOUNT_REGISTRATION', 'GRANTED',
                $5, 'CONSENT', 'LEGAL_AUDIT', $6::timestamptz, $7)`,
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
            const updated = await client.query(
              `UPDATE auth_registration_envelopes
               SET state = 'COMPLETED', committed_response = $1, updated_at = $2::timestamptz
               WHERE id = $3 AND state = 'IN_PROGRESS'`,
              [input.committedResponse, input.now, input.reservationId],
            )
            if (updated.rowCount !== 1) throw new Error('AUTH001_COMMIT_BATCH_INCOMPLETE')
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
            // Failure to resolve is still an unknown commit outcome.
            throw error
          }
          const row = outcome.rows[0] as {
            state?: string
            committed_response?: string | null
          } | undefined
          if (row?.state === 'COMPLETED' && row.committed_response === input.committedResponse) {
            return row.committed_response
          }

          // IN_PROGRESS, missing, conflicting, or unreadable outcomes remain
          // unknown. The caller must preserve the Payload projection/reservation.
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
