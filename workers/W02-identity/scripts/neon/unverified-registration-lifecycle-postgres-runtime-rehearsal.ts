import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool, type PoolClient } from 'pg'
import {
  cancelUnverifiedRegistrationLifecycleActionsPostgres,
  claimDueUnverifiedRegistrationLifecycleActionsPostgres,
  completeClaimedUnverifiedRegistrationLifecycleActionPostgres,
  retryClaimedUnverifiedRegistrationLifecycleActionPostgres,
  scheduleUnverifiedRegistrationLifecycleActionsPostgres,
} from '../../src/neon/unverified-registration-lifecycle-postgres.js'

const connectionString = process.env.W02_SCHEMA_DATABASE_URL
if (!connectionString) throw new Error('W02_SCHEMA_DATABASE_URL is required for the disposable PostgreSQL 18 rehearsal')

const adminPool = new Pool({ connectionString, max: 1 })
const runtimePool = new Pool({ connectionString, max: 1 })
let runtimeClient: PoolClient | undefined
const userIds: string[] = []
const actionIds: string[] = []

async function createPendingUser(createdAt: Date): Promise<string> {
  const userId = 'lifecycle-rehearsal-' + randomUUID()
  const email = 'lifecycle-rehearsal-' + randomUUID() + '@example.invalid'
  await adminPool.query(
    'INSERT INTO public."user" (id, name, email, email_verified, created_at, updated_at, account_state) ' +
    'VALUES ($1, $2, $3, FALSE, $4, $4, \'PENDING_VERIFICATION\')',
    [userId, 'Lifecycle PostgreSQL Rehearsal', email, createdAt],
  )
  userIds.push(userId)
  return userId
}

async function cleanup(): Promise<void> {
  if (userIds.length > 0 || actionIds.length > 0) {
    await adminPool.query(
      'DELETE FROM public.auth_unverified_registration_lifecycle_actions WHERE user_id = ANY($1::text[]) OR action_id = ANY($2::uuid[])',
      [userIds, actionIds],
    )
  }
  if (userIds.length > 0) {
    await adminPool.query('DELETE FROM public."user" WHERE id = ANY($1::text[])', [userIds])
  }
}

async function run(): Promise<void> {
  try {
    runtimeClient = await runtimePool.connect()
    await runtimeClient.query('SET ROLE luckread_runtime')
    const runtimeStore = runtimeClient as unknown as Pool
    const deletePrivilege = await runtimeClient.query(
      "SELECT has_table_privilege(current_user, 'public.auth_unverified_registration_lifecycle_actions', 'DELETE') AS can_delete",
    )
    assert.equal(deletePrivilege.rows[0]?.can_delete, false, 'runtime role must not have lifecycle action DELETE')

    const createdAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000)
    const userId = await createPendingUser(createdAt)
    const recipientRead = await runtimeClient.query<{ email: string }>(
      'SELECT email FROM public."user" WHERE id = $1',
      [userId],
    )
    assert.equal(recipientRead.rows[0]?.email?.endsWith('@example.invalid'), true, 'runtime may resolve only the canonical recipient address at send time')
    assert.equal(await scheduleUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, userId), 4)
    assert.equal(await scheduleUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, userId), 4, 'schedule must be idempotent')

    const scheduled = await adminPool.query<{ action_id: string; action_kind: string; due_at: Date }>(
      'SELECT action_id, action_kind, due_at FROM public.auth_unverified_registration_lifecycle_actions WHERE user_id = $1 ORDER BY action_kind',
      [userId],
    )
    assert.equal(scheduled.rows.length, 4)
    actionIds.push(...scheduled.rows.map((row) => row.action_id))
    const offsets: Record<string, number> = {
      REMINDER_24H: 24 * 60 * 60 * 1000,
      REMINDER_3D: 3 * 24 * 60 * 60 * 1000,
      REMINDER_7D: 7 * 24 * 60 * 60 * 1000,
      EXPIRE_30D: 30 * 24 * 60 * 60 * 1000,
    }
    for (const row of scheduled.rows) {
      assert.ok(Math.abs(row.due_at.getTime() - (createdAt.getTime() + offsets[row.action_kind])) < 10,
        'due time must be derived from immutable created_at: ' + row.action_kind)
    }

    const claimed = await claimDueUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, { limit: 10, leaseSeconds: 60 })
    assert.equal(claimed.length, 4, 'all four overdue lifecycle actions should be claimed')
    const expiredLease = claimed[0]
    await adminPool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions SET lease_expires_at = clock_timestamp() - INTERVAL \'1 second\' WHERE action_id = $1',
      [expiredLease.actionId],
    )
    const reclaimed = await claimDueUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, { limit: 10, leaseSeconds: 60 })
    assert.equal(reclaimed.length, 1)
    assert.equal(reclaimed[0].claimGeneration, expiredLease.claimGeneration + 1)
    assert.notEqual(reclaimed[0].claimToken, expiredLease.claimToken)
    assert.equal(await completeClaimedUnverifiedRegistrationLifecycleActionPostgres(runtimeStore, {
      actionId: expiredLease.actionId, claimToken: expiredLease.claimToken, claimGeneration: expiredLease.claimGeneration,
    }), false, 'stale lease owner must not complete reclaimed work')
    assert.equal(await completeClaimedUnverifiedRegistrationLifecycleActionPostgres(runtimeStore, {
      actionId: reclaimed[0].actionId, claimToken: reclaimed[0].claimToken, claimGeneration: reclaimed[0].claimGeneration,
    }), true)

    const retryAction = claimed[1]
    assert.equal(await retryClaimedUnverifiedRegistrationLifecycleActionPostgres(runtimeStore, {
      actionId: retryAction.actionId, claimToken: retryAction.claimToken, claimGeneration: retryAction.claimGeneration,
      delaySeconds: 60, errorCode: 'REHEARSAL_TRANSIENT',
    }), true)
    const retryState = await adminPool.query(
      'SELECT status, next_attempt_at > clock_timestamp() AS delayed FROM public.auth_unverified_registration_lifecycle_actions WHERE action_id = $1',
      [retryAction.actionId],
    )
    assert.equal(retryState.rows[0]?.status, 'SCHEDULED')
    assert.equal(retryState.rows[0]?.delayed, true)

    const terminalRetryAction = claimed[2]
    await adminPool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions SET attempt_count = 12 WHERE action_id = $1',
      [terminalRetryAction.actionId],
    )
    assert.equal(await retryClaimedUnverifiedRegistrationLifecycleActionPostgres(runtimeStore, {
      actionId: terminalRetryAction.actionId, claimToken: terminalRetryAction.claimToken,
      claimGeneration: terminalRetryAction.claimGeneration, delaySeconds: 60, errorCode: 'REHEARSAL_EXHAUSTED',
    }), true)
    const terminalRetry = await adminPool.query(
      'SELECT status, dead_at IS NOT NULL AS dead FROM public.auth_unverified_registration_lifecycle_actions WHERE action_id = $1',
      [terminalRetryAction.actionId],
    )
    assert.equal(terminalRetry.rows[0]?.status, 'DEAD')
    assert.equal(terminalRetry.rows[0]?.dead, true)

    const expiredTwelfthLease = claimed[3]
    await adminPool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions SET attempt_count = 12, lease_expires_at = clock_timestamp() - INTERVAL \'1 second\' WHERE action_id = $1',
      [expiredTwelfthLease.actionId],
    )
    const noClaims = await claimDueUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, { limit: 10, leaseSeconds: 60 })
    assert.equal(noClaims.length, 0, 'expired twelfth lease must be terminally dead-lettered')
    const expiredTerminal = await adminPool.query(
      'SELECT status, dead_at IS NOT NULL AS dead FROM public.auth_unverified_registration_lifecycle_actions WHERE action_id = $1',
      [expiredTwelfthLease.actionId],
    )
    assert.equal(expiredTerminal.rows[0]?.status, 'DEAD')
    assert.equal(expiredTerminal.rows[0]?.dead, true)

    assert.equal(await cancelUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, userId), 1,
      'verification cancellation should cancel the delayed retry')
    await adminPool.query('DELETE FROM public."user" WHERE id = $1', [userId])
    const cleared = await adminPool.query(
      'SELECT count(*)::int AS count FROM public.auth_unverified_registration_lifecycle_actions WHERE action_id = ANY($1::uuid[]) AND user_id IS NULL',
      [actionIds],
    )
    assert.equal(cleared.rows[0]?.count, 4, 'ON DELETE SET NULL must clear deleted identity identifiers')

    const orphanUser = await createPendingUser(createdAt)
    assert.equal(await scheduleUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, orphanUser), 4)
    const orphanActions = await adminPool.query<{ action_id: string }>(
      'SELECT action_id FROM public.auth_unverified_registration_lifecycle_actions WHERE user_id = $1',
      [orphanUser],
    )
    actionIds.push(...orphanActions.rows.map((row) => row.action_id))
    await adminPool.query('DELETE FROM public."user" WHERE id = $1', [orphanUser])
    const suppressed = await claimDueUnverifiedRegistrationLifecycleActionsPostgres(runtimeStore, { limit: 10, leaseSeconds: 60 })
    assert.equal(suppressed.length, 0, 'null-identity rows must never be returned to a dispatcher')
    const deadNullRows = await adminPool.query(
      'SELECT count(*)::int AS count FROM public.auth_unverified_registration_lifecycle_actions WHERE action_id = ANY($1::uuid[]) AND user_id IS NULL AND status = \'DEAD\' AND dead_at IS NOT NULL',
      [orphanActions.rows.map((row) => row.action_id)],
    )
    assert.equal(deadNullRows.rows[0]?.count, 4, 'null-identity actions must be terminally suppressed')

    console.log(JSON.stringify({
      status: 'W02_UNVERIFIED_REGISTRATION_LIFECYCLE_POSTGRES18_RUNTIME_PASS',
      actionsScheduled: 8,
      idempotentScheduling: true,
      canonicalCreatedAtOffsets: true,
      staleLeaseFenced: true,
      retryLimit: 12,
      expiredTwelfthLeaseDeadLettered: true,
      verificationCancellation: true,
      deletedIdentityIdCleared: true,
      nullIdentityNeverClaimed: true,
      runtimeDeleteDenied: true,
      syntheticRowsCleaned: true,
    }))
  } finally {
    try { await cleanup() } finally {
      runtimeClient?.release()
      await runtimePool.end()
      await adminPool.end()
    }
  }
}

run().catch((error: unknown) => {
  const record = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const message = error instanceof Error ? error.message : 'unknown failure'
  const safeMessage = message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\\b[0-9a-f]{8}-[0-9a-f-]{27,}\\b/gi, '[redacted-id]')
    .replace(/\\s+/g, ' ')
    .slice(0, 180)
  console.error(JSON.stringify({
    event: 'w02.unverified_registration_lifecycle.postgres18_rehearsal_failed',
    code: 'UNVERIFIED_REGISTRATION_LIFECYCLE_POSTGRES18_REHEARSAL_FAILED',
    errorName: error instanceof Error ? error.name : 'UnknownError',
    databaseCode: typeof record.code === 'string' ? record.code : undefined,
    message: safeMessage,
  }))
  process.exitCode = 1
})
