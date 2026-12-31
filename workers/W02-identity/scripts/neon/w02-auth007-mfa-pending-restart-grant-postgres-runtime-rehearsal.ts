import { Pool } from 'pg'
import { createPostgresMfaPendingRestartGrantStore } from '../../src/neon/mfa-pending-restart-grant-postgres.js'
import { buildMfaAuditEvent } from '../../src/auth/mfa-audit-events.js'

const databaseUrl = process.env.W02_RUNTIME_DATABASE_URL
if (!databaseUrl) throw new Error('W02_RUNTIME_DATABASE_URL is required')
const adminPool = new Pool({ connectionString: databaseUrl, max: 3 })
const storePool = new Pool({ connectionString: databaseUrl, max: 3 })
const runtimeStorePool = {
  async connect() {
    const client = await storePool.connect()
    await client.query('SET ROLE luckread_runtime')
    return client
  },
} as unknown as Pool
const store = createPostgresMfaPendingRestartGrantStore(runtimeStorePool)
const now = new Date()
const createdUserIds: string[] = []

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function consumeInput(userId: string, sessionId: string, grantHash: string, now: Date) {
  return {
    userId,
    sessionId,
    grantHash,
    reservationKeyHash: await sha256('mfa-pending-restart-reservation:' + grantHash),
    event: buildMfaAuditEvent({
      eventType: 'auth.mfa.enrollment_started',
      operationId: 'authMfaEnrollmentStart',
      userId,
      occurredAt: now.toISOString(),
      result: 'started',
      reasonCode: 'PENDING_ENROLLMENT_RESTARTED',
      factorState: 'PENDING_VERIFICATION',
      idempotencyKey: 'mfa-pending-restart:' + grantHash,
    }),
    now,
  }
}
function token(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
}
async function createPendingSubject(suffix: string, verified = false) {
  const userId = 'mfa-restart-rt-' + suffix
  const sessionId = 'mfa-restart-session-' + suffix
  const factorId = 'mfa-restart-factor-' + suffix
  const encryptedSecret = 'encrypted-fixture-secret-' + suffix
  const markerHash = await sha256('enrollment-marker-' + suffix)
  createdUserIds.push(userId)
  await adminPool.query(
    'INSERT INTO public."user" (id, name, email, email_verified, created_at, updated_at, account_state, two_factor_enabled, mfa_enrollment_key_hash) ' +
      'VALUES ($1, $2, $3, TRUE, $4, $4, \'ACTIVE\', FALSE, $5)',
    [userId, 'MFA restart runtime fixture', userId + '@example.invalid', now, markerHash],
  )
  await adminPool.query(
    'INSERT INTO public."session" (id, expires_at, token, created_at, updated_at, user_id) VALUES ($1, $2, $3, $4, $4, $5)',
    [sessionId, new Date(now.getTime() + 60 * 60 * 1000), token(), now, userId],
  )
  await adminPool.query(
    'INSERT INTO public."twoFactor" (id, "userId", secret, "backupCodes", verified) VALUES ($1, $2, $3, $4, $5)',
    [factorId, userId, encryptedSecret, 'encrypted-recovery-fixture-' + suffix, verified],
  )
  return { userId, sessionId, factorId, encryptedSecret }
}

try {
  // The disposable rehearsal creates luckread_runtime as a blank role.
  // Mirror the pre-existing production Better Auth core-table DML baseline;
  // the D1-01 migration itself adds only the new restart-grant table privileges.
  await adminPool.query('GRANT SELECT, UPDATE ON TABLE public."user" TO luckread_runtime')
  await adminPool.query('GRANT SELECT, UPDATE ON TABLE public."session" TO luckread_runtime')
  await adminPool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."twoFactor" TO luckread_runtime')
  await adminPool.query('GRANT SELECT, INSERT ON TABLE public.auth_007_mfa_publication_journal TO luckread_runtime')

  const privileges = await adminPool.query<{ canSelect: boolean; canInsert: boolean; canUpdate: boolean; canDelete: boolean }>(
    'SELECT has_table_privilege(\'luckread_runtime\', \'public.auth_mfa_pending_restart_grants\', \'SELECT\') AS "canSelect", ' +
      'has_table_privilege(\'luckread_runtime\', \'public.auth_mfa_pending_restart_grants\', \'INSERT\') AS "canInsert", ' +
      'has_table_privilege(\'luckread_runtime\', \'public.auth_mfa_pending_restart_grants\', \'UPDATE\') AS "canUpdate", ' +
      'has_table_privilege(\'luckread_runtime\', \'public.auth_mfa_pending_restart_grants\', \'DELETE\') AS "canDelete"',
  )
  const grant = privileges.rows[0]
  const mfaPrivileges = await adminPool.query<{
    canSelectUser: boolean
    canUpdateEnrollmentReservation: boolean
    canSelectSession: boolean
    canUpdateSession: boolean
    canSelectFactor: boolean
    canInsertFactor: boolean
    canUpdateFactor: boolean
    canDeleteFactor: boolean
    canSelectAudit: boolean
    canInsertAudit: boolean
  }>(
    "SELECT has_table_privilege('luckread_runtime', 'public.\"user\"', 'SELECT') AS \"canSelectUser\", " +
      "has_column_privilege('luckread_runtime', 'public.\"user\"', 'mfa_enrollment_key_hash', 'UPDATE') AS \"canUpdateEnrollmentReservation\", " +
      "has_table_privilege('luckread_runtime', 'public.\"session\"', 'SELECT') AS \"canSelectSession\", " +
      "has_table_privilege('luckread_runtime', 'public.\"session\"', 'UPDATE') AS \"canUpdateSession\", " +
      "has_table_privilege('luckread_runtime', 'public.\"twoFactor\"', 'SELECT') AS \"canSelectFactor\", " +
      "has_table_privilege('luckread_runtime', 'public.\"twoFactor\"', 'INSERT') AS \"canInsertFactor\", " +
      "has_table_privilege('luckread_runtime', 'public.\"twoFactor\"', 'UPDATE') AS \"canUpdateFactor\", " +
      "has_table_privilege('luckread_runtime', 'public.\"twoFactor\"', 'DELETE') AS \"canDeleteFactor\", " +
      "has_table_privilege('luckread_runtime', 'public.auth_007_mfa_publication_journal', 'SELECT') AS \"canSelectAudit\", " +
      "has_table_privilege('luckread_runtime', 'public.auth_007_mfa_publication_journal', 'INSERT') AS \"canInsertAudit\"",
  )
  const mfaPrivilege = mfaPrivileges.rows[0]
  if (!grant?.canSelect || !grant.canInsert || !grant.canUpdate || !grant.canDelete ||
      !mfaPrivilege?.canSelectUser || !mfaPrivilege.canUpdateEnrollmentReservation ||
      !mfaPrivilege.canSelectSession || !mfaPrivilege.canUpdateSession ||
      !mfaPrivilege.canSelectFactor || !mfaPrivilege.canInsertFactor || !mfaPrivilege.canUpdateFactor ||
      !mfaPrivilege.canDeleteFactor || !mfaPrivilege.canSelectAudit || !mfaPrivilege.canInsertAudit) {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_ROLE_PRIVILEGES_INCOMPLETE')
  }

  const pending = await createPendingSubject('pending')
  const rawGrant = token()
  const grantHash = await sha256(rawGrant)
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000)

  const issued = await store.issue({
    userId: pending.userId,
    sessionId: pending.sessionId,
    grantHash,
    now,
    expiresAt,
  })
  if (issued !== 'ISSUED') throw new Error('MFA_PENDING_RESTART_RUNTIME_ISSUE_FAILED:' + issued)

  const persisted = await adminPool.query<{
    grantHash: string
    factorFingerprint: string
    expiresAt: Date
  }>(
    'SELECT grant_hash AS "grantHash", factor_fingerprint AS "factorFingerprint", expires_at AS "expiresAt" ' +
      'FROM public.auth_mfa_pending_restart_grants WHERE user_id = $1',
    [pending.userId],
  )
  if (persisted.rowCount !== 1 || persisted.rows[0]?.grantHash !== grantHash ||
      persisted.rows[0]?.factorFingerprint !== await sha256(pending.encryptedSecret) ||
      persisted.rows[0]?.expiresAt.getTime() !== expiresAt.getTime()) {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_PERSISTENCE_MISMATCH')
  }
  if (JSON.stringify(persisted.rows).includes(rawGrant) || JSON.stringify(persisted.rows).includes(pending.encryptedSecret)) {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_SECRET_PERSISTENCE_DETECTED')
  }

  const pendingConsumeInput = await consumeInput(pending.userId, pending.sessionId, grantHash, now)
  const consumed = await store.consume(pendingConsumeInput)
  const replay = await store.consume(pendingConsumeInput)
  if (consumed) {
    const remainingFactor = await adminPool.query(
      'SELECT id FROM public."twoFactor" WHERE "userId" = $1',
      [pending.userId],
    )
    const reservation = await adminPool.query<{ keyHash: string }>(
      'SELECT mfa_enrollment_key_hash AS "keyHash" FROM public."user" WHERE id = $1',
      [pending.userId],
    )
    const audit = await adminPool.query<{ eventId: string }>(
      "SELECT event_id AS \"eventId\" FROM public.auth_007_mfa_publication_journal WHERE resource_id = $1 AND idempotency_key = $2",
      [pending.userId, pendingConsumeInput.event.idempotencyKey],
    )
    if (remainingFactor.rowCount !== 0 ||
        reservation.rows[0]?.keyHash !== pendingConsumeInput.reservationKeyHash ||
        audit.rowCount !== 1 || audit.rows[0]?.eventId !== pendingConsumeInput.event.eventId) {
      throw new Error('MFA_PENDING_RESTART_RUNTIME_REPLACEMENT_NOT_ATOMIC')
    }
  }
  const replacementFactorId = pending.factorId + '-replacement'
  const replacementClient = await runtimeStorePool.connect()
  let replacementInsertRowCount = 0
  try {
    const replacementInsert = await replacementClient.query(
      'INSERT INTO public."twoFactor" (id, "userId", secret, "backupCodes", verified) VALUES ($1, $2, $3, $4, FALSE)',
      [replacementFactorId, pending.userId, 'encrypted-fixture-secret-restarted', 'encrypted-recovery-fixture-restarted'],
    )
    replacementInsertRowCount = replacementInsert.rowCount ?? 0
  } finally {
    replacementClient.release()
  }
  const replacementReadback = await storePool.query<{ id: string; verified: boolean }>(
    'SELECT id, verified FROM public."twoFactor" WHERE "userId" = $1',
    [pending.userId],
  )
  if (replacementInsertRowCount !== 1 || replacementReadback.rowCount !== 1 ||
      replacementReadback.rows[0]?.id !== replacementFactorId ||
      replacementReadback.rows[0]?.verified !== false) {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_NEW_PENDING_FACTOR_NOT_CREATED')
  }

  const overlappingIssue = await store.issue({
    userId: pending.userId,
    sessionId: pending.sessionId,
    grantHash: await sha256(token()),
    now,
    expiresAt: new Date(now.getTime() + 60 * 1000),
  })
  if (!consumed || replay || overlappingIssue !== 'RESTART_IN_PROGRESS') {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_SINGLE_USE_OR_SINGLE_FLIGHT_FAILED')
  }

  const changed = await createPendingSubject('changed')
  const changedToken = token()
  const changedHash = await sha256(changedToken)
  const changedIssue = await store.issue({
    userId: changed.userId,
    sessionId: changed.sessionId,
    grantHash: changedHash,
    now,
    expiresAt,
  })
  if (changedIssue !== 'ISSUED') throw new Error('MFA_PENDING_RESTART_RUNTIME_CHANGED_FACTOR_ISSUE_FAILED')
  const changedFactorUpdate = await adminPool.query<{ id: string; secret: string }>(
    'UPDATE public."twoFactor" SET secret = $1 WHERE "userId" = $2 RETURNING id, secret',
    ['encrypted-fixture-secret-rotated', changed.userId],
  )
  if (changedFactorUpdate.rowCount !== 1 ||
      changedFactorUpdate.rows[0]?.secret !== 'encrypted-fixture-secret-rotated') {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_FACTOR_MUTATION_FIXTURE_FAILED')
  }
  const changedFactorObserved = await storePool.query<{ id: string; secret: string }>(
    'SELECT id, secret FROM public."twoFactor" WHERE "userId" = $1',
    [changed.userId],
  )
  if (changedFactorObserved.rowCount !== 1 ||
      changedFactorObserved.rows[0]?.id !== changed.factorId ||
      changedFactorObserved.rows[0]?.secret !== 'encrypted-fixture-secret-rotated') {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_FACTOR_MUTATION_NOT_VISIBLE_TO_STORE')
  }
  const wrongSessionConsume = await store.consume(await consumeInput(
    changed.userId, 'mfa-restart-session-not-owned', changedHash, now,
  ))
  if (wrongSessionConsume) throw new Error('MFA_PENDING_RESTART_RUNTIME_CONSUME_SESSION_BINDING_FAILED')
  const changedConsume = await store.consume(await consumeInput(
    changed.userId, changed.sessionId, changedHash, now,
  ))
  if (changedConsume) throw new Error('MFA_PENDING_RESTART_RUNTIME_FACTOR_FINGERPRINT_NOT_ENFORCED')

  const factorIdSubject = await createPendingSubject('factor-id')
  const factorIdHash = await sha256(token())
  const factorIdIssue = await store.issue({
    userId: factorIdSubject.userId,
    sessionId: factorIdSubject.sessionId,
    grantHash: factorIdHash,
    now,
    expiresAt,
  })
  if (factorIdIssue !== 'ISSUED') throw new Error('MFA_PENDING_RESTART_RUNTIME_FACTOR_ID_ISSUE_FAILED')
  await adminPool.query('UPDATE public."twoFactor" SET id = $1 WHERE "userId" = $2', [
    factorIdSubject.factorId + '-rotated',
    factorIdSubject.userId,
  ])
  const factorIdConsume = await store.consume(await consumeInput(
    factorIdSubject.userId, factorIdSubject.sessionId, factorIdHash, now,
  ))
  if (factorIdConsume) throw new Error('MFA_PENDING_RESTART_RUNTIME_FACTOR_ID_NOT_ENFORCED')

  const verified = await createPendingSubject('verified', true)
  const verifiedIssue = await store.issue({
    userId: verified.userId,
    sessionId: verified.sessionId,
    grantHash: await sha256(token()),
    now,
    expiresAt,
  })
  if (verifiedIssue !== 'NO_PENDING_FACTOR') {
    throw new Error('MFA_PENDING_RESTART_RUNTIME_VERIFIED_FACTOR_NOT_REJECTED')
  }

  const sessionBinding = await createPendingSubject('session-binding')
  const invalidSession = await store.issue({
    userId: sessionBinding.userId,
    sessionId: 'mfa-restart-session-not-owned',
    grantHash: await sha256(token()),
    now,
    expiresAt,
  })
  if (invalidSession !== 'SESSION_INVALID') throw new Error('MFA_PENDING_RESTART_RUNTIME_SESSION_BINDING_FAILED')

  const expiredSubject = await createPendingSubject('expired')
  const expiredHash = await sha256(token())
  const expiredIssue = await store.issue({
    userId: expiredSubject.userId,
    sessionId: expiredSubject.sessionId,
    grantHash: expiredHash,
    now,
    expiresAt,
  })
  if (expiredIssue !== 'ISSUED') throw new Error('MFA_PENDING_RESTART_RUNTIME_EXPIRY_ISSUE_FAILED')
  const expired = await store.consume(await consumeInput(
    expiredSubject.userId, expiredSubject.sessionId, expiredHash,
    new Date(now.getTime() + 6 * 60 * 1000),
  ))
  if (expired) throw new Error('MFA_PENDING_RESTART_RUNTIME_EXPIRY_NOT_ENFORCED')

  console.log('W02_AUTH007_PENDING_MFA_RESTART_POSTGRES18_RUNTIME_REHEARSAL_PASS')
} finally {
  for (const userId of createdUserIds) {
    await adminPool.query(
      'DELETE FROM public.auth_007_mfa_publication_journal WHERE resource_id = $1 AND idempotency_key LIKE $2',
      [userId, 'mfa-pending-restart:%'],
    )
    await adminPool.query('DELETE FROM public."user" WHERE id = $1', [userId])
  }
  await storePool.end()
  await adminPool.end()
}
