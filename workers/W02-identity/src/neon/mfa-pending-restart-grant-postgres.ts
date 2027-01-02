import type { Pool } from 'pg'
import type { MfaAuditEvent } from '../auth/mfa-audit-events.js'
import type {
  MfaPendingRestartGrantConsume,
  MfaPendingRestartGrantIssue,
  MfaPendingRestartGrantIssueResult,
  MfaPendingRestartGrantStore,
} from '../auth/mfa-pending-restart-grant-store.js'

const SUBJECT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const HASH_PATTERN = /^[a-f0-9]{64}$/
const SESSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/
const MAX_GRANT_TTL_MS = 5 * 60 * 1000

function assertCommon(userId: string, sessionId: string, grantHash: string, now: Date): void {
  if (!SUBJECT_PATTERN.test(userId) || !SESSION_PATTERN.test(sessionId) ||
      !HASH_PATTERN.test(grantHash) || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('invalid pending MFA restart grant input')
  }
}

async function fingerprint(encryptedSecret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(encryptedSecret))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

type LockedUser = {
  accountState: string | null
  twoFactorEnabled: boolean
  enrollmentKeyHash: string | null
  confirmationKeyHash: string | null
  confirmationRequestHash: string | null
}
type LockedFactor = { id: string; secret: string; verified: boolean }
type LockedSession = { id: string }

/**
 * Issue a short-lived grant only for an existing, explicitly unverified factor.
 * User/factor/session rows are locked in a stable order so competing issue and
 * consume operations cannot authorize a different factor or session.
 */
export async function issueMfaPendingRestartGrantPostgres(
  pool: Pool,
  input: MfaPendingRestartGrantIssue,
): Promise<MfaPendingRestartGrantIssueResult> {
  assertCommon(input.userId, input.sessionId, input.grantHash, input.now)
  if (!(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) ||
      input.expiresAt <= input.now || input.expiresAt.getTime() - input.now.getTime() > MAX_GRANT_TTL_MS) {
    throw new TypeError('invalid pending MFA restart grant expiry')
  }

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true

    const user = await client.query<LockedUser>(
      'SELECT account_state AS "accountState", two_factor_enabled AS "twoFactorEnabled", ' +
        'mfa_enrollment_key_hash AS "enrollmentKeyHash", ' +
        'mfa_enrollment_confirm_key_hash AS "confirmationKeyHash", ' +
        'mfa_enrollment_confirm_request_hash AS "confirmationRequestHash" ' +
        'FROM public."user" WHERE id = $1 FOR UPDATE',
      [input.userId],
    )
    const subject = user.rows[0]
    if (!subject || subject.accountState !== 'ACTIVE' || subject.twoFactorEnabled ||
        typeof subject.enrollmentKeyHash !== 'string' || subject.enrollmentKeyHash.length === 0 ||
        subject.confirmationKeyHash !== null || subject.confirmationRequestHash !== null) {
      await client.query('COMMIT')
      transactionOpen = false
      return 'NO_PENDING_FACTOR'
    }

    const inProgress = await client.query<{ grantId: string }>(
      'SELECT grant_id AS "grantId" FROM public.auth_mfa_pending_restart_grants ' +
        'WHERE user_id = $1 AND consumed_at IS NOT NULL AND expires_at > $2 ' +
        'ORDER BY consumed_at DESC LIMIT 1 FOR UPDATE',
      [input.userId, input.now],
    )
    if (inProgress.rowCount === 1) {
      await client.query('COMMIT')
      transactionOpen = false
      return 'RESTART_IN_PROGRESS'
    }

    const factor = await client.query<LockedFactor>(
      'SELECT id, secret, verified FROM public."twoFactor" WHERE "userId" = $1 FOR UPDATE',
      [input.userId],
    )
    const currentFactor = factor.rows[0]
    if (!currentFactor || currentFactor.verified !== false ||
        typeof currentFactor.secret !== 'string' || currentFactor.secret.length === 0) {
      await client.query('COMMIT')
      transactionOpen = false
      return 'NO_PENDING_FACTOR'
    }

    const session = await client.query<LockedSession>(
      'SELECT id FROM public."session" WHERE id = $1 AND user_id = $2 AND expires_at > $3 FOR UPDATE',
      [input.sessionId, input.userId, input.now],
    )
    if (session.rowCount !== 1) {
      await client.query('COMMIT')
      transactionOpen = false
      return 'SESSION_INVALID'
    }

    const factorFingerprint = await fingerprint(currentFactor.secret)
    await client.query(
      'DELETE FROM public.auth_mfa_pending_restart_grants WHERE user_id = $1 AND (consumed_at IS NULL OR expires_at <= $2)',
      [input.userId, input.now],
    )
    const inserted = await client.query<{ grantId: string }>(
      'INSERT INTO public.auth_mfa_pending_restart_grants ' +
        '(grant_id, user_id, session_id, factor_id, factor_fingerprint, grant_hash, expires_at, created_at) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING grant_id AS "grantId"',
      [crypto.randomUUID(), input.userId, input.sessionId, currentFactor.id,
        factorFingerprint, input.grantHash, input.expiresAt, input.now],
    )
    if (inserted.rowCount !== 1) throw new Error('MFA_PENDING_RESTART_GRANT_INSERT_INCOMPLETE')

    await client.query('COMMIT')
    transactionOpen = false
    return 'ISSUED'
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original error */ }
    }
    throw error
  } finally {
    client.release()
  }
}

function assertRestartAuditEvent(event: MfaAuditEvent, userId: string, grantHash: string): void {
  if (!event || !EVENT_ID_PATTERN.test(event.eventId) ||
      event.eventType !== 'auth.mfa.enrollment_started' ||
      event.resourceType !== 'User' || event.resourceId !== userId ||
      event.payload?.operationId !== 'authMfaEnrollmentStart' ||
      event.payload?.result !== 'started' ||
      event.payload?.reasonCode !== 'PENDING_ENROLLMENT_RESTARTED' ||
      event.payload?.factorState !== 'PENDING_VERIFICATION' ||
      event.idempotencyKey !== 'mfa-pending-restart:' + grantHash ||
      !Number.isFinite(Date.parse(event.occurredAt)) ||
      !Number.isFinite(Date.parse(event.publishedAt))) {
    throw new TypeError('invalid pending MFA restart audit event')
  }
}

const EVENT_ID_PATTERN = /^evt_[a-f0-9]{32}$/

/** Atomically consume a grant after rechecking the same live session and factor. */
export async function consumeMfaPendingRestartGrantPostgres(
  pool: Pool,
  input: MfaPendingRestartGrantConsume,
): Promise<boolean> {
  assertCommon(input.userId, input.sessionId, input.grantHash, input.now)
  if (!HASH_PATTERN.test(input.reservationKeyHash)) throw new TypeError('invalid pending MFA restart reservation hash')
  assertRestartAuditEvent(input.event, input.userId, input.grantHash)
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true

    const user = await client.query<LockedUser>(
      'SELECT account_state AS "accountState", two_factor_enabled AS "twoFactorEnabled", ' +
        'mfa_enrollment_key_hash AS "enrollmentKeyHash", ' +
        'mfa_enrollment_confirm_key_hash AS "confirmationKeyHash", ' +
        'mfa_enrollment_confirm_request_hash AS "confirmationRequestHash" ' +
        'FROM public."user" WHERE id = $1 FOR UPDATE',
      [input.userId],
    )
    const subject = user.rows[0]
    if (!subject || subject.accountState !== 'ACTIVE' || subject.twoFactorEnabled ||
        typeof subject.enrollmentKeyHash !== 'string' || subject.enrollmentKeyHash.length === 0) {
      await client.query('COMMIT')
      transactionOpen = false
      return false
    }

    const factor = await client.query<LockedFactor>(
      'SELECT id, secret, verified FROM public."twoFactor" WHERE "userId" = $1 FOR UPDATE',
      [input.userId],
    )
    const currentFactor = factor.rows[0]
    if (!currentFactor || currentFactor.verified !== false ||
        typeof currentFactor.secret !== 'string' || currentFactor.secret.length === 0) {
      await client.query('COMMIT')
      transactionOpen = false
      return false
    }

    const session = await client.query<LockedSession>(
      'SELECT id FROM public."session" WHERE id = $1 AND user_id = $2 AND expires_at > $3 FOR UPDATE',
      [input.sessionId, input.userId, input.now],
    )
    if (session.rowCount !== 1) {
      await client.query('COMMIT')
      transactionOpen = false
      return false
    }

    const grant = await client.query<{
      grantId: string
      factorId: string
      factorFingerprint: string
      expiresAt: Date
      consumedAt: Date | null
    }>(
      'SELECT grant_id AS "grantId", factor_id AS "factorId", ' +
        'factor_fingerprint AS "factorFingerprint", expires_at AS "expiresAt", consumed_at AS "consumedAt" ' +
        'FROM public.auth_mfa_pending_restart_grants ' +
        'WHERE user_id = $1 AND session_id = $2 AND grant_hash = $3 FOR UPDATE',
      [input.userId, input.sessionId, input.grantHash],
    )
    const currentGrant = grant.rows[0]
    if (!currentGrant || currentGrant.consumedAt !== null ||
        !(currentGrant.expiresAt instanceof Date) || currentGrant.expiresAt <= input.now ||
        currentGrant.factorId !== currentFactor.id ||
        currentGrant.factorFingerprint !== await fingerprint(currentFactor.secret)) {
      await client.query('COMMIT')
      transactionOpen = false
      return false
    }

    const consumed = await client.query<{ grantId: string }>(
      'UPDATE public.auth_mfa_pending_restart_grants SET consumed_at = $1 ' +
        'WHERE grant_id = $2 AND consumed_at IS NULL AND expires_at > $1 RETURNING grant_id AS "grantId"',
      [input.now, currentGrant.grantId],
    )
    if (consumed.rowCount !== 1) {
      await client.query('COMMIT')
      transactionOpen = false
      return false
    }

    const deletedFactor = await client.query<{ id: string }>(
      'DELETE FROM public."twoFactor" WHERE id = $1 AND "userId" = $2 AND verified = FALSE RETURNING id',
      [currentFactor.id, input.userId],
    )
    if (deletedFactor.rowCount !== 1 || deletedFactor.rows[0]?.id !== currentFactor.id) {
      throw new Error('MFA_PENDING_RESTART_FACTOR_REPLACEMENT_INCOMPLETE')
    }

    const reservation = await client.query<{ id: string }>(
      'UPDATE public."user" SET mfa_enrollment_key_hash = $1 ' +
        'WHERE id = $2 AND account_state = $3 AND two_factor_enabled = FALSE ' +
        'AND mfa_enrollment_key_hash IS NOT NULL ' +
        'AND mfa_enrollment_confirm_key_hash IS NULL ' +
        'AND mfa_enrollment_confirm_request_hash IS NULL RETURNING id',
      [input.reservationKeyHash, input.userId, 'ACTIVE'],
    )
    if (reservation.rowCount !== 1 || reservation.rows[0]?.id !== input.userId) {
      throw new Error('MFA_PENDING_RESTART_RESERVATION_REPLACE_INCOMPLETE')
    }

    const journal = await client.query<{ eventId: string }>(
      'INSERT INTO public.auth_007_mfa_publication_journal ' +
        '(journal_id, event_id, event_type, schema_version, resource_id, source_version, ' +
        'idempotency_key, payload, status, attempt, next_attempt_at, created_at, published_at, last_error_code) ' +
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING', 1, NULL, $9, NULL, NULL) " +
        'RETURNING event_id AS "eventId"',
      [
        crypto.randomUUID(),
        input.event.eventId,
        input.event.eventType,
        input.event.schemaVersion,
        input.event.resourceId,
        input.event.sourceVersion,
        input.event.idempotencyKey,
        JSON.stringify(input.event),
        new Date(input.event.publishedAt),
      ],
    )
    if (journal.rowCount !== 1 || journal.rows[0]?.eventId !== input.event.eventId) {
      throw new Error('MFA_PENDING_RESTART_AUDIT_WRITE_INCOMPLETE')
    }

    await client.query('COMMIT')
    transactionOpen = false
    return true
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original error */ }
    }
    throw error
  } finally {
    client.release()
  }
}

export function createPostgresMfaPendingRestartGrantStore(pool: Pool): MfaPendingRestartGrantStore {
  return {
    issue: input => issueMfaPendingRestartGrantPostgres(pool, input),
    consume: input => consumeMfaPendingRestartGrantPostgres(pool, input),
  }
}
