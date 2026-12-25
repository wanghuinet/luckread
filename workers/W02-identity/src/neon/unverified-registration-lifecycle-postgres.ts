import type { Pool } from 'pg'

export type UnverifiedRegistrationActionKind = 'REMINDER_24H' | 'REMINDER_3D' | 'REMINDER_7D' | 'EXPIRE_30D'
export type UnverifiedRegistrationAction = {
  actionId: string
  userId: string | null
  actionKind: UnverifiedRegistrationActionKind
  claimGeneration: number
  claimToken: string
  leaseExpiresAt: Date | string
  attemptCount: number
  dueAt: Date | string
}

export class UnverifiedRegistrationLifecycleStoreError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'SCHEDULE_INCOMPLETE' | 'PERSISTENCE_FAILED', message: string) {
    super(message)
    this.name = 'UnverifiedRegistrationLifecycleStoreError'
  }
}

function assertUserId(userId: string): void {
  if (typeof userId !== 'string' || userId.length < 1 || userId.length > 128) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'userId must be 1-128 characters')
  }
}

/** Schedule all four actions from immutable Better Auth created_at. */
export async function scheduleUnverifiedRegistrationLifecycleActionsPostgres(pool: Pool, userId: string): Promise<number> {
  assertUserId(userId)
  try {
    const result = await pool.query<{ identityCount: number; eligible: number; actionCount: number }>(
      'WITH identity AS (SELECT id, created_at, account_state, email_verified FROM public."user" WHERE id = $1),' +
      ' eligible_user AS (' +
      ' SELECT id, created_at FROM identity WHERE account_state = \'PENDING_VERIFICATION\' AND email_verified = FALSE' +
      ' ), inserted AS (' +
      ' INSERT INTO public.auth_unverified_registration_lifecycle_actions (user_id, action_kind, due_at, next_attempt_at)' +
      ' SELECT u.id, plan.action_kind, u.created_at + plan.delay, u.created_at + plan.delay' +
      ' FROM eligible_user u CROSS JOIN (VALUES' +
      ' (\'REMINDER_24H\'::text, INTERVAL \'24 hours\'),' +
      ' (\'REMINDER_3D\'::text, INTERVAL \'3 days\'),' +
      ' (\'REMINDER_7D\'::text, INTERVAL \'7 days\'),' +
      ' (\'EXPIRE_30D\'::text, INTERVAL \'30 days\')' +
      ' ) AS plan(action_kind, delay) ON CONFLICT (user_id, action_kind) DO NOTHING RETURNING action_id' +
      ' ) SELECT (SELECT count(*)::int FROM identity) AS "identityCount", (SELECT count(*)::int FROM eligible_user) AS eligible,' +
      ' ((SELECT count(*)::int FROM inserted) + (SELECT count(*)::int FROM public.auth_unverified_registration_lifecycle_actions' +
      ' WHERE user_id = $1 AND action_kind IN (\'REMINDER_24H\',\'REMINDER_3D\',\'REMINDER_7D\',\'EXPIRE_30D\'))) AS "actionCount"',
      [userId],
    )
    const row = result.rows[0]
    if (!row || Number(row.identityCount) !== 1) {
      throw new UnverifiedRegistrationLifecycleStoreError('SCHEDULE_INCOMPLETE', 'created identity was not found for lifecycle scheduling')
    }
    if (Number(row.eligible) === 0) return 0
    if (Number(row.eligible) !== 1 || Number(row.actionCount) !== 4) {
      throw new UnverifiedRegistrationLifecycleStoreError('SCHEDULE_INCOMPLETE', 'pending identity lifecycle schedule is incomplete')
    }
    return Number(row.actionCount)
  } catch (error) {
    if (error instanceof UnverifiedRegistrationLifecycleStoreError) throw error
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle schedule persistence failed')
  }
}

/** Verification wins over any unclaimed or in-flight action. */
export async function cancelUnverifiedRegistrationLifecycleActionsPostgres(pool: Pool, userId: string): Promise<number> {
  assertUserId(userId)
  try {
    const result = await pool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
      'SET status = \'CANCELLED\', cancelled_at = clock_timestamp(), updated_at = clock_timestamp(), claim_token = NULL, lease_expires_at = NULL ' +
      'WHERE user_id = $1 AND status IN (\'SCHEDULED\', \'CLAIMED\')',
      [userId],
    )
    return result.rowCount ?? 0
  } catch {
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle cancellation failed')
  }
}

/** Atomic bounded claim; expired leases are reclaimed with a new fencing generation. */
export async function claimDueUnverifiedRegistrationLifecycleActionsPostgres(
  pool: Pool,
  input: { limit?: number; leaseSeconds?: number; actionKinds?: readonly UnverifiedRegistrationActionKind[] } = {},
): Promise<UnverifiedRegistrationAction[]> {
  const limit = input.limit ?? 25
  const leaseSeconds = input.leaseSeconds ?? 300
  const actionKinds = input.actionKinds
  const allowedKinds: readonly UnverifiedRegistrationActionKind[] = ['REMINDER_24H', 'REMINDER_3D', 'REMINDER_7D', 'EXPIRE_30D']
  if (actionKinds && (actionKinds.length < 1 || actionKinds.some((kind) => !allowedKinds.includes(kind)))) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'claim action kinds are invalid')
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'claim bounds are invalid')
  }
  try {
    const result = await pool.query<UnverifiedRegistrationAction>(
      'WITH exhausted AS (' +
      ' UPDATE public.auth_unverified_registration_lifecycle_actions SET status = \'DEAD\', dead_at = clock_timestamp(),' +
      ' updated_at = clock_timestamp(), claim_token = NULL, lease_expires_at = NULL' +
      ' WHERE ((user_id IS NULL AND status IN (\'SCHEDULED\', \'CLAIMED\')) OR (status = \'CLAIMED\' AND lease_expires_at <= clock_timestamp() AND (attempt_count >= 12 OR updated_at <= clock_timestamp() - INTERVAL \'23 hours\')) OR (status = \'SCHEDULED\' AND attempt_count > 0 AND updated_at <= clock_timestamp() - INTERVAL \'23 hours\')) ' +
      ' AND ($3::text[] IS NULL OR action_kind = ANY($3::text[])) RETURNING action_id' +
      ' ), candidates AS (' +
      ' SELECT action_id FROM public.auth_unverified_registration_lifecycle_actions' +
      ' WHERE user_id IS NOT NULL AND ($3::text[] IS NULL OR action_kind = ANY($3::text[])) AND ((status = \'SCHEDULED\' AND due_at <= clock_timestamp() AND next_attempt_at <= clock_timestamp() AND attempt_count < 12)' +
      ' OR (status = \'CLAIMED\' AND lease_expires_at <= clock_timestamp() AND attempt_count < 12))' +
      ' ORDER BY next_attempt_at ASC, due_at ASC, action_id ASC LIMIT $1 FOR UPDATE SKIP LOCKED' +
      ' ), claimed AS (' +
      ' UPDATE public.auth_unverified_registration_lifecycle_actions a' +
      ' SET status = \'CLAIMED\', claim_generation = a.claim_generation + 1, claim_token = gen_random_uuid(),' +
      ' lease_expires_at = clock_timestamp() + ($2 * INTERVAL \'1 second\'),' +
      ' attempt_count = a.attempt_count + 1, updated_at = clock_timestamp()' +
      ' FROM candidates c WHERE a.action_id = c.action_id' +
      ' RETURNING a.action_id AS "actionId", a.user_id AS "userId", a.action_kind AS "actionKind",' +
      ' a.claim_generation AS "claimGeneration", a.claim_token AS "claimToken", a.lease_expires_at AS "leaseExpiresAt",' +
      ' a.attempt_count AS "attemptCount", a.due_at AS "dueAt"' +
      ' ) SELECT * FROM claimed ORDER BY "dueAt", "actionId"',
      [limit, leaseSeconds, actionKinds ? [...actionKinds] : null],
    )
    const rows = result.rows.map((row) => ({ ...row, claimGeneration: Number(row.claimGeneration) }))
    if (rows.some((row) => !Number.isSafeInteger(row.claimGeneration) || row.claimGeneration < 1)) {
      throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle claim generation is outside the safe integer range')
    }
    return rows
  } catch {
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle action claim failed')
  }
}

/** Complete only the exact lease owner; stale workers cannot finalize reclaimed work. */
export async function completeClaimedUnverifiedRegistrationLifecycleActionPostgres(
  pool: Pool,
  input: { actionId: string; claimToken: string; claimGeneration: number },
): Promise<boolean> {
  if (!input || !input.actionId || !input.claimToken || !Number.isSafeInteger(input.claimGeneration) || input.claimGeneration < 1) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'claim fence is invalid')
  }
  try {
    const result = await pool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
      'SET status = \'COMPLETED\', completed_at = clock_timestamp(), updated_at = clock_timestamp(), claim_token = NULL, lease_expires_at = NULL ' +
      'WHERE action_id = $1 AND status = \'CLAIMED\' AND claim_token = $2 AND claim_generation = $3',
      [input.actionId, input.claimToken, input.claimGeneration],
    )
    return result.rowCount === 1
  } catch {
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle action completion failed')
  }
}

/** Retry transient failures with bounded backoff and a payload-free error code. */
export async function retryClaimedUnverifiedRegistrationLifecycleActionPostgres(
  pool: Pool,
  input: { actionId: string; claimToken: string; claimGeneration: number; delaySeconds: number; errorCode: string },
): Promise<boolean> {
  if (!input || !input.actionId || !input.claimToken || !Number.isSafeInteger(input.claimGeneration) || input.claimGeneration < 1 ||
      !Number.isInteger(input.delaySeconds) || input.delaySeconds < 1 || input.delaySeconds > 86400 ||
      !/^[A-Z0-9_.-]{1,80}$/.test(input.errorCode)) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'lifecycle retry input is invalid')
  }
  try {
    const result = await pool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
      'SET status = CASE WHEN attempt_count >= 12 THEN \'DEAD\' ELSE \'SCHEDULED\' END,' +
      ' dead_at = CASE WHEN attempt_count >= 12 THEN clock_timestamp() ELSE NULL END,' +
      ' next_attempt_at = CASE WHEN attempt_count >= 12 THEN next_attempt_at ELSE clock_timestamp() + ($4 * INTERVAL \'1 second\') END,' +
      ' last_error_code = $5, updated_at = clock_timestamp(), claim_token = NULL, lease_expires_at = NULL ' +
      'WHERE action_id = $1 AND status = \'CLAIMED\' AND claim_token = $2 AND claim_generation = $3',
      [input.actionId, input.claimToken, input.claimGeneration, input.delaySeconds, input.errorCode],
    )
    return result.rowCount === 1
  } catch {
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle action retry scheduling failed')
  }
}


/** Permanently stop a claimed action after a non-retryable provider rejection. */
export async function failClaimedUnverifiedRegistrationLifecycleActionPostgres(
  pool: Pool,
  input: { actionId: string; claimToken: string; claimGeneration: number; errorCode: string },
): Promise<boolean> {
  if (!input || !input.actionId || !input.claimToken || !Number.isSafeInteger(input.claimGeneration) || input.claimGeneration < 1 ||
      !/^[A-Z0-9_.-]{1,80}$/.test(input.errorCode)) {
    throw new UnverifiedRegistrationLifecycleStoreError('INVALID_INPUT', 'lifecycle failure input is invalid')
  }
  try {
    const result = await pool.query(
      'UPDATE public.auth_unverified_registration_lifecycle_actions ' +
      'SET status = \'DEAD\', dead_at = clock_timestamp(), last_error_code = $4, updated_at = clock_timestamp(), claim_token = NULL, lease_expires_at = NULL ' +
      'WHERE action_id = $1 AND status = \'CLAIMED\' AND claim_token = $2 AND claim_generation = $3',
      [input.actionId, input.claimToken, input.claimGeneration, input.errorCode],
    )
    return result.rowCount === 1
  } catch {
    throw new UnverifiedRegistrationLifecycleStoreError('PERSISTENCE_FAILED', 'lifecycle action failure finalization failed')
  }
}
