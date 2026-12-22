import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import {
  createPostgresRegistrationOperationStore,
  RegistrationOperationStoreError,
} from '../../src/neon/registration-operation-postgres.js'
import {
  createPostgresRegistrationConsentWriter,
  RegistrationConsentStoreError,
} from '../../src/neon/registration-consent-postgres.js'
import { executeRegistrationOperation } from '../../src/neon/registration-operation-command.js'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const databaseUrl = process.env.W02_SCHEMA_DATABASE_URL
const childMode = process.env.W02_REGISTRATION_RECOVERY_CHILD_MODE

function assertDisposableDatabase(url: string): void {
  const parsed = new URL(url)
  assert(
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      parsed.port === '5432' &&
      parsed.pathname === '/luckread_schema',
    'registration process recovery rehearsal is restricted to disposable local luckread_schema',
  )
}

function reservationInput() {
  const idempotencyKey = process.env.W02_REGISTRATION_RECOVERY_IDEMPOTENCY_KEY
  const fingerprint = process.env.W02_REGISTRATION_RECOVERY_FINGERPRINT
  assert(idempotencyKey && fingerprint, 'recovery child requires its synthetic idempotency key and fingerprint')
  return {
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey,
    requestFingerprint: fingerprint,
    leaseSeconds: 90,
    retentionHours: 24,
  }
}

function consentValues(operationId: string, userId: string, createdAt: string) {
  const createdAtMs = Date.parse(createdAt)
  assert(Number.isFinite(createdAtMs), 'registration operation timestamp must be valid')
  return {
    consentRecordId: operationId,
    userId,
    policyVersion: 'registration-process-recovery-rehearsal.v1',
    retentionUntil: new Date(createdAtMs + 365 * 24 * 60 * 60 * 1000).toISOString(),
    sourceAuthority: 'PRIV-004',
  }
}

async function runChild(mode: 'commit-ack-lost' | 'recover'): Promise<void> {
  assert(databaseUrl, 'W02_SCHEMA_DATABASE_URL is required')
  assertDisposableDatabase(databaseUrl)
  const userId = process.env.W02_REGISTRATION_RECOVERY_USER_ID
  assert(userId, 'recovery child requires a synthetic user ID')
  const pool = new Pool({ connectionString: databaseUrl, max: 4 })
  const store = createPostgresRegistrationOperationStore(pool)

  try {
    let commitAckWasDropped = false
    const consentPool = mode === 'commit-ack-lost'
      ? {
          connect: async () => {
            const client = await pool.connect()
            return {
              query: async (sql: string, values?: unknown[]) => {
                const result = values ? await client.query(sql, values as never) : await client.query(sql)
                if (sql.trim().toUpperCase() === 'COMMIT' && !commitAckWasDropped) {
                  // The PostgreSQL server has committed. Simulate the client
                  // losing the successful COMMIT acknowledgement afterwards.
                  commitAckWasDropped = true
                  throw new Error('INJECTED_COMMIT_ACK_LOSS_AFTER_SERVER_COMMIT')
                }
                return result
              },
              release: () => client.release(),
            }
          },
        } as unknown as Pool
      : pool
    const consentWriter = createPostgresRegistrationConsentWriter(consentPool)

    try {
      const result = await executeRegistrationOperation({
        store,
        reservation: reservationInput(),
        evaluateRisk: async () => ({
          decisionId: randomUUID(),
          policyVersion: 'registration-process-recovery-risk.v1',
          outcome: 'ALLOW' as const,
          reasonCodes: ['DISPOSABLE_PG18_PROCESS_RECOVERY_REHEARSAL'],
          expiresInSeconds: 900,
        }),
        prepareIdentity: async ({ existingIdentityId }) => {
          if (mode === 'commit-ack-lost') {
            assert(existingIdentityId === null, 'first owner must not receive a pre-existing identity')
            await pool.query(
              'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, FALSE, clock_timestamp(), clock_timestamp())',
              [userId, 'REG-S2 process recovery rehearsal', userId + '@example.invalid'],
            )
          } else {
            assert(existingIdentityId === userId, 'recovery owner must receive the exact journaled W02 identity ID')
            const existing = await pool.query('SELECT id FROM "user" WHERE id = $1', [userId])
            assert(existing.rowCount === 1, 'the identity created by the first process must survive process exit')
          }
          return { userId, accountState: 'PENDING_VERIFICATION' }
        },
        commitConsent: async ({ userId: consentUserId, operationId, createdAt }) => {
          await consentWriter.commit(consentValues(operationId, consentUserId, createdAt))
        },
      })

      if (mode === 'commit-ack-lost') {
        throw new Error('expected the first process to observe a lost COMMIT acknowledgement')
      }
      assert(result.kind === 'COMPLETED', 'recovery process must complete the existing registration operation')
      process.stdout.write(JSON.stringify({ status: 'RECOVERY_PROCESS_COMPLETED', kind: result.kind }))
    } catch (error) {
      if (
        mode !== 'commit-ack-lost' ||
        !commitAckWasDropped ||
        !(error instanceof RegistrationConsentStoreError) ||
        error.code !== 'UNAVAILABLE'
      ) {
        throw error
      }
      process.stdout.write(JSON.stringify({
        status: 'FIRST_PROCESS_EXIT_AFTER_COMMITTED_CONSENT_ACK_LOSS',
        consentCommitAcknowledgementObserved: false,
      }))
      process.exitCode = 73
    }
  } finally {
    await pool.end()
  }
}

function runChildProcess(mode: 'commit-ack-lost' | 'recover', env: NodeJS.ProcessEnv): Promise<{
  code: number | null
  stdout: string
  stderr: string
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url)], {
      cwd: process.cwd(),
      env: { ...process.env, ...env, W02_REGISTRATION_RECOVERY_CHILD_MODE: mode },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timeout = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk })
    child.once('error', (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timeout)
      resolve({ code, stdout, stderr })
    })
  })
}

/**
 * Runs two separate Node processes against disposable PostgreSQL:
 * process one commits Consent but loses the COMMIT acknowledgement and exits;
 * a new process then claims the expired lease, reuses the journaled identity,
 * retries the same Consent ID idempotently and completes the operation.
 */
export async function runRegistrationRecoveryProcessRehearsal(url: string): Promise<
  | { status: 'PASS'; processRestarted: true; commitAckLostAfterCommit: true; identityReused: true; consentExactlyOnce: true; recoveredGeneration: number }
  | { status: 'SKIPPED_W02_SCHEMA_ONLY'; reason: string }
> {
  assertDisposableDatabase(url)
  const pool = new Pool({ connectionString: url, max: 4 })
  const consentTable = await pool.query<{ table_name: string | null }>(
    "SELECT to_regclass('public.consents')::text AS table_name",
  )
  if (!consentTable.rows[0]?.table_name) {
    await pool.end()
    return {
      status: 'SKIPPED_W02_SCHEMA_ONLY',
      reason: 'W02-only schema rehearsal does not apply the historical W01 order-760 consents table; the full D1-01 manifest rehearsal runs this scenario after order 760.',
    }
  }
  const userId = 'w02-process-recovery-' + randomUUID()
  const idempotencyKey = 'registration-process-recovery:' + randomUUID()
  const fingerprint = 'hmac-sha256:k1:' + 'a'.repeat(64)
  let operationId: string | undefined

  try {
    const childEnv = {
      W02_SCHEMA_DATABASE_URL: url,
      W02_REGISTRATION_RECOVERY_USER_ID: userId,
      W02_REGISTRATION_RECOVERY_IDEMPOTENCY_KEY: idempotencyKey,
      W02_REGISTRATION_RECOVERY_FINGERPRINT: fingerprint,
    }
    const first = await runChildProcess('commit-ack-lost', childEnv)
    assert(first.code === 73, 'first process must exit at the injected post-COMMIT acknowledgement-loss boundary')
    assert(
      first.stdout.includes('FIRST_PROCESS_EXIT_AFTER_COMMITTED_CONSENT_ACK_LOSS'),
      'first process must confirm the consent COMMIT acknowledgement was dropped after the database commit',
    )
    assert(!first.stderr.includes('password') && !first.stderr.includes('credential'), 'rehearsal stderr must not expose credential material')

    const journal = await pool.query<{
      operation_id: string
      state: string
      lease_generation: string
      identity_id: string | null
    }>(
      'SELECT operation_id, state, lease_generation::text, identity_id FROM auth_registration_operations ' +
      'WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3',
      ['ACCOUNT_REGISTRATION', 'authRegister', idempotencyKey],
    )
    assert(journal.rowCount === 1, 'the first process must leave exactly one durable operation')
    operationId = journal.rows[0]!.operation_id
    assert(journal.rows[0]!.state === 'IDENTITY_CREATED', 'lost consent acknowledgement must leave a recoverable IDENTITY_CREATED operation')
    assert(journal.rows[0]!.identity_id === userId, 'the durable journal must retain the original immutable identity ID')

    const committedConsent = await pool.query<{ id: string; actor_subject_id: string; policy_version: string }>(
      'SELECT id, actor_subject_id, policy_version FROM consents WHERE id = $1',
      [operationId],
    )
    assert(
      committedConsent.rowCount === 1 &&
        committedConsent.rows[0]?.actor_subject_id === userId &&
        committedConsent.rows[0]?.policy_version === 'registration-process-recovery-rehearsal.v1',
      'the first process must have committed exactly one consent row before losing its acknowledgement',
    )

    const expired = await pool.query(
      'UPDATE auth_registration_operations SET lease_expires_at = clock_timestamp() - interval \'1 second\' ' +
      'WHERE operation_id = $1 AND state = \'IDENTITY_CREATED\'',
      [operationId],
    )
    assert(expired.rowCount === 1, 'the disposable test operation must be made eligible for fenced recovery')

    const recovered = await runChildProcess('recover', childEnv)
    assert(recovered.code === 0, 'the new recovery process must exit successfully')
    assert(recovered.stdout.includes('RECOVERY_PROCESS_COMPLETED'), 'the new process must complete the original operation')
    assert(!recovered.stderr.includes('password') && !recovered.stderr.includes('credential'), 'recovery stderr must not expose credential material')

    const finalJournal = await pool.query<{
      state: string
      lease_generation: string
      identity_id: string
    }>(
      'SELECT state, lease_generation::text, identity_id FROM auth_registration_operations WHERE operation_id = $1',
      [operationId],
    )
    assert(finalJournal.rowCount === 1, 'the recovered operation must remain durable')
    assert(finalJournal.rows[0]?.state === 'COMPLETED', 'the new process must complete the existing operation')
    assert(Number(finalJournal.rows[0]?.lease_generation) === 2, 'the new process must own the next fencing generation')
    assert(finalJournal.rows[0]?.identity_id === userId, 'recovery must preserve the exact original identity ID')

    const finalConsent = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM consents WHERE id = $1 AND actor_subject_id = $2',
      [operationId, userId],
    )
    assert(finalConsent.rows[0]?.count === '1', 'idempotent consent recovery must leave exactly one consent row')
    const finalUser = await pool.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM "user" WHERE id = $1',
      [userId],
    )
    assert(finalUser.rows[0]?.count === '1', 'recovery must not create a duplicate W02 identity')

    return {
      status: 'PASS',
      processRestarted: true,
      commitAckLostAfterCommit: true,
      identityReused: true,
      consentExactlyOnce: true,
      recoveredGeneration: Number(finalJournal.rows[0]!.lease_generation),
    }
  } finally {
    if (!operationId) {
      const existing = await pool.query<{ operation_id: string }>(
        'SELECT operation_id FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3',
        ['ACCOUNT_REGISTRATION', 'authRegister', idempotencyKey],
      )
      operationId = existing.rows[0]?.operation_id
    }
    if (operationId) {
      await pool.query('DELETE FROM auth_registration_projection_outbox WHERE operation_id = $1', [operationId])
      await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [operationId])
      await pool.query('DELETE FROM consents WHERE id = $1', [operationId])
      await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [operationId])
    }
    await pool.query('DELETE FROM "user" WHERE id = $1', [userId])
    await pool.end()
  }
}

if (childMode === 'commit-ack-lost' || childMode === 'recover') {
  if (!databaseUrl) throw new Error('W02_SCHEMA_DATABASE_URL is required')
  await runChild(childMode)
}
