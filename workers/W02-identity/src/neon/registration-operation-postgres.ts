import type { Pool } from 'pg'
import { randomUUID } from 'node:crypto'

export type RegistrationReservationInput = {
  operationId: string
  scope: string
  endpoint: string
  idempotencyKey: string
  requestFingerprint: string
  leaseSeconds: number
  retentionHours: number
}

export type RegistrationReservation =
  | { kind: 'ACQUIRED'; operationId: string; generation: number; leaseToken: string; state: 'IN_PROGRESS' | 'IDENTITY_CREATED'; identityId: string | null }
  | { kind: 'REPLAY'; status: number; body: Record<string, unknown> }
  | { kind: 'IN_PROGRESS' }
  | { kind: 'KEY_CONFLICT' }

export type RegistrationProjectionEvent = {
  eventId: string
  operationId: string
  identityId: string
  payload: Record<string, unknown>
}

export class RegistrationOperationStoreError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'FENCED' | 'UNAVAILABLE', message: string) {
    super(message)
    this.name = 'RegistrationOperationStoreError'
  }
}

function assertInput(input: RegistrationReservationInput): void {
  if (!input || !input.operationId || input.operationId.length > 128 ||
      !input.scope || input.scope.length > 128 ||
      !input.endpoint || input.endpoint.length > 256 ||
      !input.idempotencyKey || input.idempotencyKey.length > 256 ||
      !/^hmac-sha256:k1:[0-9a-f]{64}$/.test(input.requestFingerprint) ||
      !Number.isInteger(input.leaseSeconds) || input.leaseSeconds < 5 || input.leaseSeconds > 300 ||
      !Number.isInteger(input.retentionHours) || input.retentionHours < 1 || input.retentionHours > 168) {
    throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid registration reservation input')
  }
}

/**
 * W02-owned durable operation store. Every state transition is fenced by both
 * lease_generation and lease_token. All lease comparisons use the database clock.
 */
export function createPostgresRegistrationOperationStore(pool: Pool) {
  return {
    async reserve(input: RegistrationReservationInput): Promise<RegistrationReservation> {
      assertInput(input)
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        const selected = await client.query<{
          operationId: string; fingerprint: string; state: string; generation: string;
          leaseExpired: boolean; identityId: string | null; responseStatus: number | null;
          responseBody: Record<string, unknown> | null
        }>(
          'SELECT operation_id AS "operationId", request_fingerprint AS fingerprint, state, ' +
          'lease_generation::text AS generation, (lease_expires_at <= clock_timestamp()) AS "leaseExpired", ' +
          'identity_id AS "identityId", response_status AS "responseStatus", response_body AS "responseBody" ' +
          'FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3 FOR UPDATE',
          [input.scope, input.endpoint, input.idempotencyKey],
        )
        const existing = selected.rows[0]
        if (existing) {
          if (existing.fingerprint !== input.requestFingerprint) {
            await client.query('COMMIT')
            return { kind: 'KEY_CONFLICT' }
          }
          if (existing.state === 'COMPLETED' && existing.responseStatus && existing.responseBody) {
            await client.query('COMMIT')
            return { kind: 'REPLAY', status: existing.responseStatus, body: existing.responseBody }
          }
          if (!existing.leaseExpired) {
            await client.query('COMMIT')
            return { kind: 'IN_PROGRESS' }
          }
          const leaseToken = randomUUID()
          const updated = await client.query<{ generation: string; state: 'IN_PROGRESS' | 'IDENTITY_CREATED'; identityId: string | null }>(
            'UPDATE auth_registration_operations SET lease_generation = lease_generation + 1, lease_token = $2::uuid, ' +
            "lease_expires_at = clock_timestamp() + ($3::text || ' seconds')::interval, updated_at = clock_timestamp() " +
            'WHERE operation_id = $1 RETURNING lease_generation::text AS generation, state, identity_id AS "identityId"',
            [existing.operationId, leaseToken, input.leaseSeconds],
          )
          await client.query('COMMIT')
          const row = updated.rows[0]
          return { kind: 'ACQUIRED', operationId: existing.operationId, generation: Number(row.generation), leaseToken, state: row.state, identityId: row.identityId }
        }
        const leaseToken = randomUUID()
        const inserted = await client.query(
          "INSERT INTO auth_registration_operations (operation_id, idempotency_scope, endpoint, idempotency_key, request_fingerprint, lease_token, lease_expires_at, expires_at) " +
          "VALUES ($1, $2, $3, $4, $5, $6::uuid, clock_timestamp() + ($7::text || ' seconds')::interval, " +
          "clock_timestamp() + ($8::text || ' hours')::interval) ON CONFLICT (idempotency_scope, endpoint, idempotency_key) DO NOTHING RETURNING operation_id",
          [input.operationId, input.scope, input.endpoint, input.idempotencyKey, input.requestFingerprint, leaseToken, input.leaseSeconds, input.retentionHours],
        )
        if (inserted.rowCount !== 1) {
          await client.query('ROLLBACK')
          return { kind: 'IN_PROGRESS' }
        }
        await client.query('COMMIT')
        return { kind: 'ACQUIRED', operationId: input.operationId, generation: 1, leaseToken, state: 'IN_PROGRESS', identityId: null }
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration reservation unavailable')
      } finally {
        client.release()
      }
    },

    async recordIdentityCreated(input: {
      operationId: string; generation: number; leaseToken: string; identityId: string;
      eventId: string; projectionPayload: Record<string, unknown>
    }): Promise<RegistrationProjectionEvent> {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        const updated = await client.query(
          "UPDATE auth_registration_operations SET state = 'IDENTITY_CREATED', identity_id = $4, updated_at = clock_timestamp() " +
          "WHERE operation_id = $1 AND lease_generation = $2 AND lease_token = $3::uuid AND lease_expires_at > clock_timestamp() " +
          "AND state IN ('IN_PROGRESS', 'IDENTITY_CREATED') AND (identity_id IS NULL OR identity_id = $4)",
          [input.operationId, input.generation, input.leaseToken, input.identityId],
        )
        if (updated.rowCount !== 1) throw new RegistrationOperationStoreError('FENCED', 'registration lease was fenced')
        const outbox = await client.query<{ eventId: string }>(
          "INSERT INTO auth_registration_projection_outbox (event_id, operation_id, identity_id, event_type, payload) " +
          "VALUES ($1::uuid, $2, $3, 'IDENTITY_PROFILE_PROJECTION_REQUESTED', $4::jsonb) " +
          "ON CONFLICT (operation_id, event_type) DO UPDATE SET updated_at = auth_registration_projection_outbox.updated_at " +
          "WHERE auth_registration_projection_outbox.identity_id = EXCLUDED.identity_id " +
          "AND auth_registration_projection_outbox.payload = EXCLUDED.payload " +
          "RETURNING event_id::text AS \"eventId\"",
          [input.eventId, input.operationId, input.identityId, JSON.stringify(input.projectionPayload)],
        )
        if (outbox.rowCount !== 1 || !outbox.rows[0]?.eventId) {
          throw new RegistrationOperationStoreError('FENCED', 'registration projection intent conflicts with the existing operation')
        }
        await client.query('COMMIT')
        return { eventId: outbox.rows[0].eventId, operationId: input.operationId, identityId: input.identityId, payload: input.projectionPayload }
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration identity journal unavailable')
      } finally {
        client.release()
      }
    },

    async complete(input: {
      operationId: string; generation: number; leaseToken: string;
      responseStatus: number; responseBody: Record<string, unknown>
    }): Promise<void> {
      const result = await pool.query(
        "UPDATE auth_registration_operations SET state = 'COMPLETED', response_status = $4, response_body = $5::jsonb, " +
        'updated_at = clock_timestamp() WHERE operation_id = $1 AND lease_generation = $2 AND lease_token = $3::uuid ' +
        "AND lease_expires_at > clock_timestamp() AND state = 'IDENTITY_CREATED'",
        [input.operationId, input.generation, input.leaseToken, input.responseStatus, JSON.stringify(input.responseBody)],
      )
      if (result.rowCount !== 1) throw new RegistrationOperationStoreError('FENCED', 'registration lease was fenced')
    },
  }
}
