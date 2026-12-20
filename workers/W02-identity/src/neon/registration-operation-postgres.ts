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
  | { kind: 'ACQUIRED'; operationId: string; generation: number; leaseToken: string; state: 'IN_PROGRESS' | 'IDENTITY_CREATED'; identityId: string | null; createdAt: string }
  | { kind: 'REPLAY'; status: number; body: Record<string, unknown> }
  | { kind: 'IN_PROGRESS' }
  | { kind: 'KEY_CONFLICT' }
  | { kind: 'EXPIRED' }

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
        type ExistingOperation = {
          operationId: string
          fingerprint: string
          state: string
          generation: string
          leaseExpired: boolean
          retentionExpired: boolean
          identityId: string | null
          createdAt: string
          responseStatus: number | null
          responseBody: Record<string, unknown> | null
        }
        const resolveExisting = async (existing: ExistingOperation): Promise<RegistrationReservation> => {
          // Compare the fingerprint before returning any status so a key can
          // never be used to probe or replay a different canonical request.
          if (existing.fingerprint !== input.requestFingerprint) return { kind: 'KEY_CONFLICT' }
          // Expired idempotency keys are tombstoned, not silently recycled.
          // This prevents an old retry from creating a second identity.
          if (existing.retentionExpired) return { kind: 'EXPIRED' }
          if (existing.state === 'COMPLETED' && existing.responseStatus && existing.responseBody) {
            return { kind: 'REPLAY', status: existing.responseStatus, body: existing.responseBody }
          }
          if (!existing.leaseExpired) return { kind: 'IN_PROGRESS' }

          const leaseToken = randomUUID()
          const updated = await client.query<{ generation: string; state: 'IN_PROGRESS' | 'IDENTITY_CREATED'; identityId: string | null; createdAt: string }>(
            'UPDATE auth_registration_operations SET state = CASE WHEN state = \'FAILED\' THEN \'IN_PROGRESS\' ELSE state END, ' +
            'lease_generation = lease_generation + 1, lease_token = $2::uuid, ' +
            "lease_expires_at = clock_timestamp() + ($3::text || ' seconds')::interval, updated_at = clock_timestamp() " +
            'WHERE operation_id = $1 RETURNING lease_generation::text AS generation, state, identity_id AS "identityId", ' +
            'to_char(created_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS "createdAt"',
            [existing.operationId, leaseToken, input.leaseSeconds],
          )
          const row = updated.rows[0]
          if (!row) throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration reservation could not be recovered')
          return { kind: 'ACQUIRED', operationId: existing.operationId, generation: Number(row.generation), leaseToken, state: row.state, identityId: row.identityId, createdAt: row.createdAt }
        }

        const selectExisting = () => client.query<ExistingOperation>(
          'SELECT operation_id AS "operationId", request_fingerprint AS fingerprint, state, ' +
          'lease_generation::text AS generation, (lease_expires_at <= clock_timestamp()) AS "leaseExpired", ' +
          '(expires_at <= clock_timestamp()) AS "retentionExpired", identity_id AS "identityId", ' +
          'to_char(created_at AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') AS "createdAt", ' +
          'response_status AS "responseStatus", response_body AS "responseBody" ' +
          'FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3 FOR UPDATE',
          [input.scope, input.endpoint, input.idempotencyKey],
        )
        const selected = await selectExisting()
        const existing = selected.rows[0]
        if (existing) {
          const result = await resolveExisting(existing)
          await client.query('COMMIT')
          return result
        }
        const leaseToken = randomUUID()
        const inserted = await client.query(
          "INSERT INTO auth_registration_operations (operation_id, idempotency_scope, endpoint, idempotency_key, request_fingerprint, lease_token, lease_expires_at, expires_at) " +
          "VALUES ($1, $2, $3, $4, $5, $6::uuid, clock_timestamp() + ($7::text || ' seconds')::interval, " +
          "clock_timestamp() + ($8::text || ' hours')::interval) ON CONFLICT (idempotency_scope, endpoint, idempotency_key) DO NOTHING " +
          "RETURNING operation_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS \"createdAt\"",
          [input.operationId, input.scope, input.endpoint, input.idempotencyKey, input.requestFingerprint, leaseToken, input.leaseSeconds, input.retentionHours],
        )
        if (inserted.rowCount !== 1) {
          // ON CONFLICT waits for a concurrent inserter. Under READ COMMITTED,
          // a new SELECT now sees its committed row; compare its fingerprint
          // instead of incorrectly reporting every race as IN_PROGRESS.
          const raced = await selectExisting()
          const racedOperation = raced.rows[0]
          if (!racedOperation) throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration reservation race could not be reconciled')
          const result = await resolveExisting(racedOperation)
          await client.query('COMMIT')
          return result
        }
        await client.query('COMMIT')
        const insertedRow = inserted.rows[0] as { createdAt?: string } | undefined
        if (!insertedRow?.createdAt) throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration reservation timestamp unavailable')
        return { kind: 'ACQUIRED', operationId: input.operationId, generation: 1, leaseToken, state: 'IN_PROGRESS', identityId: null, createdAt: insertedRow.createdAt }
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration reservation unavailable')
      } finally {
        client.release()
      }
    },

    async recordRiskDecision(input: {
      operationId: string
      generation: number
      leaseToken: string
      decisionId: string
      policyVersion: string
      outcome: 'ALLOW' | 'DENY' | 'INDETERMINATE'
      reasonCodes: string[]
      expiresInSeconds: number
    }): Promise<void> {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      if (!input.operationId || !Number.isSafeInteger(input.generation) || input.generation < 1 ||
          !uuid.test(input.leaseToken) || !uuid.test(input.decisionId) ||
          !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(input.policyVersion) ||
          !['ALLOW', 'DENY', 'INDETERMINATE'].includes(input.outcome) ||
          !Array.isArray(input.reasonCodes) || input.reasonCodes.length < 1 || input.reasonCodes.length > 8 ||
          input.reasonCodes.some((code) => typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(code)) ||
          !Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 60 || input.expiresInSeconds > 86400) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid registration risk decision')
      }
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        const inserted = await client.query<{ decisionId: string }>(
          "INSERT INTO auth_registration_risk_decisions " +
          "(decision_id, operation_id, lease_generation, policy_version, outcome, reason_codes, decided_at, expires_at) " +
          "SELECT $1::uuid, op.operation_id, op.lease_generation, $5, $6, $7::jsonb, decision_time.decided_at, " +
          "decision_time.decided_at + ($8::text || ' seconds')::interval " +
          "FROM auth_registration_operations op CROSS JOIN (SELECT clock_timestamp() AS decided_at) decision_time " +
          "WHERE op.operation_id = $2 AND op.lease_generation = $3 AND op.lease_token = $4::uuid " +
          "AND op.lease_expires_at > clock_timestamp() AND op.state IN ('IN_PROGRESS', 'IDENTITY_CREATED') " +
          "ON CONFLICT (operation_id, lease_generation) DO NOTHING " +
          "RETURNING decision_id::text AS \"decisionId\"",
          [input.decisionId, input.operationId, input.generation, input.leaseToken,
            input.policyVersion, input.outcome, JSON.stringify(input.reasonCodes), input.expiresInSeconds],
        )
        if (inserted.rowCount !== 1) {
          const existing = await client.query<{
            decisionId: string; policyVersion: string; outcome: string; reasonCodes: string[]
          }>(
            "SELECT decision_id::text AS \"decisionId\", policy_version AS \"policyVersion\", " +
            "outcome, reason_codes AS \"reasonCodes\" FROM auth_registration_risk_decisions " +
            "WHERE operation_id = $1 AND lease_generation = $2 FOR UPDATE",
            [input.operationId, input.generation],
          )
          const row = existing.rows[0]
          const same = row && row.decisionId === input.decisionId &&
            row.policyVersion === input.policyVersion && row.outcome === input.outcome &&
            JSON.stringify(row.reasonCodes) === JSON.stringify(input.reasonCodes)
          if (!same) throw new RegistrationOperationStoreError('FENCED', 'registration risk decision conflicts with the current operation lease')
        }
        await client.query('COMMIT')
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration risk decision persistence unavailable')
      } finally {
        client.release()
      }
    },

    async recordIdentityCreated(input: {
      operationId: string; generation: number; leaseToken: string; identityId: string;
      eventId: string; projectionPayload: Record<string, unknown>
    }): Promise<RegistrationProjectionEvent> {
      // The outbox is a cross-worker boundary. Rebuild a minimal public profile
      // here instead of persisting an arbitrary caller-controlled object.
      const payload = input.projectionPayload
      const allowedFields = new Set(['id', 'username', 'name', 'bio', 'image', 'locale', 'timezone'])
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
          Object.keys(payload).some((key) => !allowedFields.has(key)) ||
          payload.id !== input.identityId ||
          typeof payload.username !== 'string' || !/^[A-Za-z0-9]{6,32}$/.test(payload.username) ||
          typeof payload.name !== 'string' || payload.name.trim().length < 1 || payload.name.length > 80 ||
          (payload.bio !== undefined && payload.bio !== null && (typeof payload.bio !== 'string' || payload.bio.length > 300)) ||
          (payload.image !== undefined && payload.image !== null && (typeof payload.image !== 'string' || payload.image.length > 2048)) ||
          (payload.locale !== undefined && payload.locale !== null && (typeof payload.locale !== 'string' || payload.locale.length > 35)) ||
          (payload.timezone !== undefined && payload.timezone !== null && (typeof payload.timezone !== 'string' || payload.timezone.length > 64))) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'registration projection payload is not allowlisted')
      }
      const safePayload = {
        id: payload.id,
        username: payload.username,
        name: payload.name.trim(),
        bio: payload.bio ?? null,
        image: payload.image ?? null,
        locale: payload.locale ?? null,
        timezone: payload.timezone ?? null,
      }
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
          [input.eventId, input.operationId, input.identityId, JSON.stringify(safePayload)],
        )
        if (outbox.rowCount !== 1 || !outbox.rows[0]?.eventId) {
          throw new RegistrationOperationStoreError('FENCED', 'registration projection intent conflicts with the existing operation')
        }
        await client.query('COMMIT')
        return { eventId: outbox.rows[0].eventId, operationId: input.operationId, identityId: input.identityId, payload: safePayload }
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration identity journal unavailable')
      } finally {
        client.release()
      }
    },

    async renewLease(input: {
      operationId: string; generation: number; leaseToken: string; leaseSeconds: number
    }): Promise<boolean> {
      if (!input.operationId || !Number.isSafeInteger(input.generation) || input.generation < 1 ||
          !input.leaseToken || !Number.isInteger(input.leaseSeconds) ||
          input.leaseSeconds < 5 || input.leaseSeconds > 300) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid registration lease renewal')
      }
      try {
        const result = await pool.query(
          "UPDATE auth_registration_operations SET lease_expires_at = clock_timestamp() + ($4::text || ' seconds')::interval, updated_at = clock_timestamp() " +
          "WHERE operation_id = $1 AND lease_generation = $2 AND lease_token = $3::uuid " +
          "AND lease_expires_at > clock_timestamp() AND state IN ('IN_PROGRESS', 'IDENTITY_CREATED')",
          [input.operationId, input.generation, input.leaseToken, input.leaseSeconds],
        )
        return result.rowCount === 1
      } catch {
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration lease renewal unavailable')
      }
    },

    async claimProjectionEvents(input: {
      limit: number; leaseSeconds: number; maxAttempts: number
    }): Promise<Array<RegistrationProjectionEvent & { attemptCount: number; leaseToken: string }>> {
      if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100 ||
          !Number.isInteger(input.leaseSeconds) || input.leaseSeconds < 5 || input.leaseSeconds > 300 ||
          !Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid projection claim input')
      }
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query("SET LOCAL statement_timeout = '5000ms'")
        // A worker crash before ack/retry must not create an infinite reclaim
        // loop. Exhausted expired leases are terminalized by the next claimant.
        await client.query(
          "UPDATE auth_registration_projection_outbox SET status = 'DEAD', lease_token = NULL, " +
          "lease_expires_at = NULL, last_error_code = 'LEASE_ATTEMPTS_EXHAUSTED', updated_at = clock_timestamp() " +
          "WHERE status = 'LEASED' AND lease_expires_at <= clock_timestamp() AND attempt_count >= $1",
          [input.maxAttempts],
        )
        const selected = await client.query<{
          eventId: string; operationId: string; identityId: string;
          payload: Record<string, unknown>; attemptCount: number
        }>(
          "SELECT o.event_id::text AS \"eventId\", o.operation_id AS \"operationId\", o.identity_id AS \"identityId\", " +
          "o.payload, o.attempt_count AS \"attemptCount\" FROM auth_registration_projection_outbox o " +
          "INNER JOIN auth_registration_operations op ON op.operation_id = o.operation_id AND op.state = 'COMPLETED' " +
          "WHERE ((o.status = 'PENDING' AND o.available_at <= clock_timestamp()) " +
          "OR (o.status = 'LEASED' AND o.lease_expires_at <= clock_timestamp())) " +
          "AND o.attempt_count < $2 " +
          "ORDER BY o.available_at, o.created_at FOR UPDATE OF o SKIP LOCKED LIMIT $1",
          [input.limit, input.maxAttempts],
        )
        const claimed: Array<RegistrationProjectionEvent & { attemptCount: number; leaseToken: string }> = []
        for (const row of selected.rows) {
          const leaseToken = randomUUID()
          const updated = await client.query<{ attemptCount: number }>(
            "UPDATE auth_registration_projection_outbox SET status = 'LEASED', lease_token = $2::uuid, " +
            "lease_expires_at = clock_timestamp() + ($3::text || ' seconds')::interval, " +
            "attempt_count = attempt_count + 1, updated_at = clock_timestamp() " +
            "WHERE event_id = $1::uuid AND (status = 'PENDING' OR (status = 'LEASED' AND lease_expires_at <= clock_timestamp())) " +
            "RETURNING attempt_count AS \"attemptCount\"",
            [row.eventId, leaseToken, input.leaseSeconds],
          )
          if (updated.rowCount !== 1 || !updated.rows[0]) {
            throw new RegistrationOperationStoreError('FENCED', 'projection event claim was fenced')
          }
          claimed.push({
            eventId: row.eventId,
            operationId: row.operationId,
            identityId: row.identityId,
            payload: row.payload,
            attemptCount: updated.rows[0].attemptCount,
            leaseToken,
          })
        }
        await client.query('COMMIT')
        return claimed
      } catch (error) {
        try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'projection event claim unavailable')
      } finally {
        client.release()
      }
    },

    async acknowledgeProjectionEvent(input: {
      eventId: string; leaseToken: string
    }): Promise<void> {
      if (!input.eventId || !input.leaseToken) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid projection acknowledgement')
      }
      try {
        const result = await pool.query(
          "UPDATE auth_registration_projection_outbox SET status = 'DELIVERED', delivered_at = clock_timestamp(), " +
          "lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = clock_timestamp() " +
          "WHERE event_id = $1::uuid AND status = 'LEASED' AND lease_token = $2::uuid " +
          "AND lease_expires_at > clock_timestamp()",
          [input.eventId, input.leaseToken],
        )
        if (result.rowCount !== 1) throw new RegistrationOperationStoreError('FENCED', 'projection acknowledgement was fenced')
      } catch (error) {
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'projection acknowledgement unavailable')
      }
    },

    async retryProjectionEvent(input: {
      eventId: string; leaseToken: string; delaySeconds: number;
      maxAttempts: number; errorCode: string
    }): Promise<'PENDING' | 'DEAD'> {
      if (!input.eventId || !input.leaseToken ||
          !Number.isInteger(input.delaySeconds) || input.delaySeconds < 0 || input.delaySeconds > 86400 ||
          !Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20 ||
          !/^[A-Z0-9_.-]{1,80}$/.test(input.errorCode)) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid projection retry input')
      }
      try {
        const result = await pool.query<{ status: 'PENDING' | 'DEAD' }>(
          "UPDATE auth_registration_projection_outbox SET " +
          "status = CASE WHEN attempt_count >= $4 THEN 'DEAD' ELSE 'PENDING' END, " +
          "available_at = CASE WHEN attempt_count >= $4 THEN available_at ELSE clock_timestamp() + ($3::text || ' seconds')::interval END, " +
          "lease_token = NULL, lease_expires_at = NULL, last_error_code = $5, updated_at = clock_timestamp() " +
          "WHERE event_id = $1::uuid AND status = 'LEASED' AND lease_token = $2::uuid " +
          "AND lease_expires_at > clock_timestamp() RETURNING status",
          [input.eventId, input.leaseToken, input.delaySeconds, input.maxAttempts, input.errorCode],
        )
        if (result.rowCount !== 1 || !result.rows[0]) {
          throw new RegistrationOperationStoreError('FENCED', 'projection retry was fenced')
        }
        return result.rows[0].status
      } catch (error) {
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'projection retry unavailable')
      }
    },

    async replayDeadProjectionEvent(eventId: string): Promise<boolean> {
      if (!eventId) throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid projection replay event')
      try {
        const result = await pool.query(
          "UPDATE auth_registration_projection_outbox SET status = 'PENDING', attempt_count = 0, " +
          "available_at = clock_timestamp(), lease_token = NULL, lease_expires_at = NULL, " +
          "last_error_code = NULL, updated_at = clock_timestamp() WHERE event_id = $1::uuid AND status = 'DEAD'",
          [eventId],
        )
        return result.rowCount === 1
      } catch {
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'projection replay unavailable')
      }
    },

    async fail(input: {
      operationId: string; generation: number; leaseToken: string; failureCode: string
    }): Promise<void> {
      if (!input.operationId || !Number.isSafeInteger(input.generation) || input.generation < 1 ||
          !input.leaseToken || !/^[A-Z0-9_.-]{1,80}$/.test(input.failureCode)) {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'invalid registration failure transition')
      }
      try {
        const result = await pool.query(
          "UPDATE auth_registration_operations AS operation SET state = 'FAILED', failure_code = $4, " +
          "lease_expires_at = CASE WHEN EXISTS (" +
          "SELECT 1 FROM auth_registration_risk_decisions risk " +
          "WHERE risk.operation_id = operation.operation_id " +
          "AND risk.lease_generation = operation.lease_generation " +
          "AND risk.outcome = 'DENY' " +
          "AND risk.reason_codes ?| ARRAY['TURNSTILE_CHALLENGE_REJECTED', 'CHALLENGE_MISSING_OR_INVALID_SIZE']) " +
          "THEN clock_timestamp() ELSE operation.lease_expires_at END, " +
          "updated_at = clock_timestamp() " +
          "WHERE operation.operation_id = $1 AND operation.lease_generation = $2 AND operation.lease_token = $3::uuid " +
          "AND operation.lease_expires_at > clock_timestamp() " +
          "AND operation.state = 'IN_PROGRESS' AND operation.identity_id IS NULL",
          [input.operationId, input.generation, input.leaseToken, input.failureCode],
        )
        if (result.rowCount !== 1) throw new RegistrationOperationStoreError('FENCED', 'registration failure transition was fenced')
      } catch (error) {
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration failure transition unavailable')
      }
    },

    async complete(input: {
      operationId: string; generation: number; leaseToken: string;
      responseStatus: number; responseBody: Record<string, unknown>
    }): Promise<void> {
      const body = input.responseBody
      const keys = body && typeof body === 'object' && !Array.isArray(body)
        ? Object.keys(body).sort()
        : []
      if (!input.operationId || input.operationId.length > 128 ||
          !Number.isSafeInteger(input.generation) || input.generation < 1 ||
          !input.leaseToken ||
          ![201, 202].includes(input.responseStatus) ||
          keys.length !== 2 || keys[0] !== 'accountState' || keys[1] !== 'userId' ||
          typeof body.userId !== 'string' || body.userId.length < 1 || body.userId.length > 128 ||
          body.accountState !== 'PENDING_VERIFICATION') {
        throw new RegistrationOperationStoreError('INVALID_INPUT', 'registration completion response is not allowlisted')
      }
      try {
        const result = await pool.query(
          "UPDATE auth_registration_operations SET state = 'COMPLETED', response_status = $4, response_body = $5::jsonb, " +
          'updated_at = clock_timestamp() WHERE operation_id = $1 AND lease_generation = $2 AND lease_token = $3::uuid ' +
          "AND lease_expires_at > clock_timestamp() AND state = 'IDENTITY_CREATED'",
          [input.operationId, input.generation, input.leaseToken, input.responseStatus, JSON.stringify({
            userId: body.userId,
            accountState: body.accountState,
          })],
        )
        if (result.rowCount !== 1) throw new RegistrationOperationStoreError('FENCED', 'registration lease was fenced')
      } catch (error) {
        if (error instanceof RegistrationOperationStoreError) throw error
        throw new RegistrationOperationStoreError('UNAVAILABLE', 'registration completion unavailable')
      }
    },
  }
}
