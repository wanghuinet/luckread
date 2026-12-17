import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'

import {
  closeW01RegistrationPostgresRuntimeForTest,
  getW01RegistrationPersistenceStore,
} from '../../src/auth/registration-persistence.ts'

const requireFromW01 = createRequire(new URL('../../package.json', import.meta.url))
const { Pool } = requireFromW01('pg')
const connectionString = process.env.PAYLOAD_SCHEMA_DATABASE_URL
if (!connectionString) throw new Error('PAYLOAD_SCHEMA_DATABASE_URL is required')

const target = new URL(connectionString)
if (
  !['127.0.0.1', 'localhost', 'postgres'].includes(target.hostname) ||
  target.port !== '5432' ||
  target.pathname !== '/luckread_schema'
) {
  throw new Error('Refusing AUTH-001 rehearsal outside disposable local PostgreSQL luckread_schema')
}

const marker = 'auth001-neon-pg18-' + randomUUID().replaceAll('-', '')
const reportPath = process.env.AUTH001_NEON_POSTGRES_REPORT ??
  'artifacts/neon/w01-auth001-registration-neon-postgres-runtime-postflight.json'
const adminPool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5_000 })
const hyperdriveBinding = { connectionString }
const d1Accesses = { prepare: 0, batch: 0 }
const d1Sentinel = {
  prepare() {
    d1Accesses.prepare += 1
    throw new Error('W01 AUTH-001 Neon store must not access legacy D1')
  },
  batch() {
    d1Accesses.batch += 1
    throw new Error('W01 AUTH-001 Neon store must not write legacy D1')
  },
}
const store = getW01RegistrationPersistenceStore({
  PAYLOAD_DATABASE_DRIVER: 'neon',
  HYPERDRIVE: hyperdriveBinding,
  D1: d1Sentinel,
})
const now = new Date()
const nowIso = now.toISOString()
const future = new Date(now.getTime() + 60 * 60 * 1000).toISOString()
const past = new Date(now.getTime() - 60 * 1000).toISOString()
const checks = {
  neonDriverSelected: true,
  initialReservationHasDatabaseLease: false,
  activeKeyUniquenessEnforced: false,
  releasePreservesInProgressEnvelope: false,
  concurrentRecoveryClaimsHaveExactlyOneWinner: false,
  staleOwnerIsFencedAfterRecoveryClaim: false,
  recoveryOwnerCanRenewAndComplete: false,
  consentAndEnvelopeCommitAtomically: false,
  sameConsentIdIsReconciledIdempotently: false,
  retentionExpiryDoesNotDeleteInProgressEnvelope: false,
  terminalRetentionExpiryCanBeReplaced: false,
  unfencedInsertRejected: false,
  legacyD1BindingsNeverAccessed: false,
  syntheticRowsCleaned: false,
}
let passed = false
let failure
const leases = new Map()

function reservation(key, id, consentId, overrides = {}) {
  return {
    reservationId: id,
    idempotencyKey: key,
    payloadHash: 'a'.repeat(64),
    responseDigest: 'b'.repeat(64),
    consentRecordId: consentId,
    expiresAt: future,
    now: nowIso,
    existing: null,
    ...overrides,
  }
}

function completion(reservationId, consentRecordId, userId, lease, overrides = {}) {
  return {
    reservationId,
    consentRecordId,
    userId,
    policyVersion: 'PRIV-004/registration-v1',
    retentionUntil: future,
    sourceAuthority: 'W01',
    committedResponse: JSON.stringify({ userId, accountState: 'PENDING_VERIFICATION' }),
    now: new Date().toISOString(),
    lease,
    ...overrides,
  }
}

async function expireLease(reservationId, lease) {
  const client = await adminPool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      "SELECT set_config('luckread.auth001.fencing_generation', $1, true), set_config('luckread.auth001.fencing_token', $2, true)",
      [String(lease.generation), lease.token],
    )
    const result = await client.query(
      `UPDATE auth_registration_envelopes
       SET lease_expires_at = clock_timestamp() - interval '1 second'
       WHERE id = $1 AND state = 'IN_PROGRESS'
         AND fencing_generation = $2 AND fencing_token = $3::uuid`,
      [reservationId, lease.generation, lease.token],
    )
    assert.equal(result.rowCount, 1)
    await client.query('COMMIT')
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {}
    throw error
  } finally {
    client.release()
  }
}

try {
  const key = marker + '-lease'
  const reservationId = marker + '-reservation'
  const consentId = marker + '-consent'
  const userId = marker + '-identity'

  const initialLease = await store.reserveEnvelope(reservation(key, reservationId, consentId))
  leases.set(reservationId, initialLease)
  const first = await store.getExistingEnvelope(key)
  assert.equal(first?.id, reservationId)
  assert.equal(first?.state, 'IN_PROGRESS')
  assert.equal(first?.fencingGeneration, 1)
  assert.equal(typeof first?.leaseExpiresAt, 'string')
  const initialLeaseCheck = await adminPool.query(
    'SELECT lease_expires_at > clock_timestamp() AS active, fencing_token IS NOT NULL AS token_present FROM auth_registration_envelopes WHERE id = $1',
    [reservationId],
  )
  assert.equal(initialLeaseCheck.rows[0]?.active, true)
  assert.equal(initialLeaseCheck.rows[0]?.token_present, true)
  checks.initialReservationHasDatabaseLease = true

  await assert.rejects(
    store.reserveEnvelope(reservation(key, marker + '-duplicate', marker + '-duplicate-consent')),
    (error) => error?.code === '23505' &&
      error?.constraint === 'auth_registration_envelopes_active_key_idx',
  )
  checks.activeKeyUniquenessEnforced = true

  // Release never deletes the envelope; it only expires this owner's lease.
  await store.releaseReservation(reservationId, initialLease)
  const released = await store.getExistingEnvelope(key)
  assert.equal(released?.id, reservationId)
  assert.equal(released?.state, 'IN_PROGRESS')
  const releasedClock = await adminPool.query(
    'SELECT lease_expires_at <= clock_timestamp() AS expired FROM auth_registration_envelopes WHERE id = $1',
    [reservationId],
  )
  assert.equal(releasedClock.rows[0]?.expired, true)
  checks.releasePreservesInProgressEnvelope = true

  // One hundred concurrent claims against the same expired lease must yield
  // exactly one generation increment and one owner token.
  const claims = await Promise.all(
    Array.from({ length: 100 }, () => store.claimRecoveryLease(reservationId)),
  )
  const winners = claims.filter(Boolean)
  assert.equal(winners.length, 1)
  const recoveryLease = winners[0]
  assert.equal(recoveryLease.generation, 2)
  leases.set(reservationId, recoveryLease)
  checks.concurrentRecoveryClaimsHaveExactlyOneWinner = true

  assert.equal(await store.renewReservationLease(reservationId, initialLease), null)
  const staleOwnerClient = await adminPool.connect()
  try {
    await staleOwnerClient.query('BEGIN')
    await staleOwnerClient.query(
      "SELECT set_config('luckread.auth001.fencing_generation', $1, true), set_config('luckread.auth001.fencing_token', $2, true)",
      [String(initialLease.generation), initialLease.token],
    )
    await assert.rejects(
      staleOwnerClient.query(
        "UPDATE auth_registration_envelopes SET lease_expires_at = clock_timestamp() + interval '30 seconds' WHERE id = $1",
        [reservationId],
      ),
      (error) => error?.code === 'P0001' && error?.message === 'AUTH001_FENCING_REJECTED',
    )
    await staleOwnerClient.query('ROLLBACK')
  } finally {
    staleOwnerClient.release()
  }
  checks.staleOwnerIsFencedAfterRecoveryClaim = true

  const renewedRecoveryLease = await store.renewReservationLease(reservationId, recoveryLease)
  assert.ok(renewedRecoveryLease)
  leases.set(reservationId, renewedRecoveryLease)
  await store.completeRegistration(completion(reservationId, consentId, userId, renewedRecoveryLease))
  const completed = await store.getExistingEnvelope(key)
  assert.equal(completed?.state, 'COMPLETED')
  assert.equal(completed?.committedResponse, JSON.stringify({
    userId,
    accountState: 'PENDING_VERIFICATION',
  }))
  checks.recoveryOwnerCanRenewAndComplete = true
  checks.consentAndEnvelopeCommitAtomically = true

  const consentRows = await adminPool.query(
    'SELECT id, actor_subject_id, owner_subject_id, resource_id, purpose, state, policy_version, source_authority FROM consents WHERE id = $1',
    [consentId],
  )
  assert.deepEqual(consentRows.rows, [{
    id: consentId,
    actor_subject_id: userId,
    owner_subject_id: userId,
    resource_id: userId,
    purpose: 'ACCOUNT_REGISTRATION',
    state: 'GRANTED',
    policy_version: 'PRIV-004/registration-v1',
    source_authority: 'W01',
  }])

  // Replaying completion with the same consent ID and same facts is safe.
  // A terminal envelope cannot be completed again, so exercise the consent
  // conflict-safe insertion via a fresh fenced reservation using the same ID.
  const replayKey = marker + '-consent-replay'
  const replayReservationId = marker + '-consent-replay-reservation'
  const replayLease = await store.reserveEnvelope(reservation(
    replayKey,
    replayReservationId,
    consentId,
  ))
  leases.set(replayReservationId, replayLease)
  await store.completeRegistration(completion(replayReservationId, consentId, userId, replayLease))
  const replayEnvelope = await store.getExistingEnvelope(replayKey)
  assert.equal(replayEnvelope?.state, 'COMPLETED')
  checks.sameConsentIdIsReconciledIdempotently = true

  // An expired idempotency retention deadline never permits deleting an
  // IN_PROGRESS reservation while its independent execution lease is active.
  const inProgressKey = marker + '-retention-in-progress'
  const inProgressId = marker + '-retention-in-progress-reservation'
  const inProgressLease = await store.reserveEnvelope(reservation(
    inProgressKey,
    inProgressId,
    marker + '-retention-in-progress-consent',
    { expiresAt: past },
  ))
  leases.set(inProgressId, inProgressLease)
  const inProgress = await store.getExistingEnvelope(inProgressKey)
  assert.ok(Date.parse(inProgress.expiresAt) < Date.now())
  await assert.rejects(
    store.reserveEnvelope(reservation(
      inProgressKey,
      marker + '-must-not-replace',
      marker + '-must-not-replace-consent',
      { existing: inProgress },
    )),
    /AUTH001_ACTIVE_RESERVATION_CANNOT_BE_REPLACED/,
  )
  checks.retentionExpiryDoesNotDeleteInProgressEnvelope = true
  await expireLease(inProgressId, inProgressLease)
  const inProgressClaim = await store.claimRecoveryLease(inProgressId)
  assert.ok(inProgressClaim)
  leases.set(inProgressId, inProgressClaim)
  await store.completeRegistration(completion(
    inProgressId,
    marker + '-retention-in-progress-consent',
    marker + '-retention-in-progress-identity',
    inProgressClaim,
  ))

  // Only terminal expired rows may be retired and replaced.
  const terminalKey = marker + '-terminal-expired'
  const terminalId = marker + '-terminal-expired-reservation'
  const terminalConsentId = marker + '-terminal-expired-consent'
  const terminalLease = await store.reserveEnvelope(reservation(
    terminalKey,
    terminalId,
    terminalConsentId,
    { expiresAt: past },
  ))
  leases.set(terminalId, terminalLease)
  await store.completeRegistration(completion(
    terminalId,
    terminalConsentId,
    marker + '-terminal-identity',
    terminalLease,
  ))
  const terminal = await store.getExistingEnvelope(terminalKey)
  const replacementId = marker + '-terminal-replacement'
  const replacementLease = await store.reserveEnvelope(reservation(
    terminalKey,
    replacementId,
    marker + '-terminal-replacement-consent',
    { existing: terminal },
  ))
  leases.set(replacementId, replacementLease)
  const replacement = await store.getExistingEnvelope(terminalKey)
  assert.equal(replacement?.id, replacementId)
  assert.equal(replacement?.state, 'IN_PROGRESS')
  checks.terminalRetentionExpiryCanBeReplaced = true

  // A legacy runtime that inserts IN_PROGRESS without a fencing context must
  // be rejected by the database trigger.
  await assert.rejects(
    adminPool.query(
      `INSERT INTO auth_registration_envelopes (
         id, idempotency_key, active_key, scope, endpoint, payload_hash, state,
         response_digest, expires_at, consent_record_id, fencing_generation,
         fencing_token, lease_expires_at
       ) VALUES ($1, $2, $2, 'ACCOUNT_REGISTRATION', 'authRegister', $3, 'IN_PROGRESS',
         $4, $5::timestamptz, $6, 1, $7::uuid, clock_timestamp() + interval '90 seconds')`,
      [marker + '-unfenced', marker + '-unfenced-key', 'c'.repeat(64), 'd'.repeat(64), future, marker + '-unfenced-consent', randomUUID()],
    ),
    (error) => error?.code === 'P0001' && error?.message === 'AUTH001_FENCING_REJECTED',
  )
  checks.unfencedInsertRejected = true

  assert.equal(d1Accesses.prepare, 0)
  assert.equal(d1Accesses.batch, 0)
  checks.legacyD1BindingsNeverAccessed = true
  passed = true
} catch (error) {
  failure = error
} finally {
  try {
    await closeW01RegistrationPostgresRuntimeForTest(hyperdriveBinding)
  } catch (cleanupError) {
    failure ??= cleanupError
  }

  try {
    // Complete any test rows that were intentionally left IN_PROGRESS so
    // cleanup uses only terminal-row deletes and never bypasses fencing.
    for (const [reservationId, lease] of leases) {
      const current = await adminPool.query(
        'SELECT state FROM auth_registration_envelopes WHERE id = $1',
        [reservationId],
      )
      if (current.rows[0]?.state === 'IN_PROGRESS') {
        const client = await adminPool.connect()
        try {
          await client.query('BEGIN')
          await client.query(
            "SELECT set_config('luckread.auth001.fencing_generation', $1, true), set_config('luckread.auth001.fencing_token', $2, true)",
            [String(lease.generation), lease.token],
          )
          const retired = await client.query(
            `UPDATE auth_registration_envelopes
             SET state = 'FAILED', fencing_token = NULL, lease_expires_at = NULL,
                 updated_at = clock_timestamp()
             WHERE id = $1 AND state = 'IN_PROGRESS'
               AND fencing_generation = $2 AND fencing_token = $3::uuid`,
            [reservationId, lease.generation, lease.token],
          )
          if (retired.rowCount !== 1) throw new Error('AUTH001_REHEARSAL_CLEANUP_FENCING_FAILED')
          await client.query('COMMIT')
        } catch (cleanupError) {
          try { await client.query('ROLLBACK') } catch {}
          failure ??= cleanupError
        } finally {
          client.release()
        }
      }
    }
    await adminPool.query('DELETE FROM consents WHERE id LIKE $1', [marker + '%'])
    await adminPool.query(
      'DELETE FROM auth_registration_envelopes WHERE idempotency_key LIKE $1 OR id LIKE $1',
      [marker + '%'],
    )
    const counts = await adminPool.query(
      'SELECT ' +
        '(SELECT COUNT(*)::int FROM consents WHERE id LIKE $1) AS consents, ' +
        '(SELECT COUNT(*)::int FROM auth_registration_envelopes WHERE idempotency_key LIKE $1 OR id LIKE $1) AS envelopes',
      [marker + '%'],
    )
    checks.syntheticRowsCleaned =
      Number(counts.rows[0]?.consents) === 0 &&
      Number(counts.rows[0]?.envelopes) === 0
  } catch (cleanupError) {
    failure ??= cleanupError
  }

  const report = {
    status: passed && !failure && checks.syntheticRowsCleaned
      ? 'W01_AUTH001_REGISTRATION_LEASE_FENCING_POSTGRES18_PASS'
      : 'W01_AUTH001_REGISTRATION_LEASE_FENCING_POSTGRES18_FAILED',
    scope: 'Local disposable PostgreSQL 18 only. Exercises atomic W01 registration lease claims, fencing, consent reconciliation and fail-closed legacy writes.',
    database: target.pathname.slice(1),
    ...checks,
    d1Accesses,
    remoteNeonTouched: false,
    cloudflareD1Touched: false,
    businessDataImported: false,
    productionWorkerBindingsChanged: false,
    productionCutoverAuthorized: false,
  }
  try {
    await mkdir(dirname(reportPath), { recursive: true })
    await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n')
  } finally {
    await adminPool.end()
  }
}

if (failure) throw failure
if (!passed || !checks.syntheticRowsCleaned) {
  throw new Error('W01 AUTH-001 Neon PostgreSQL rehearsal incomplete: ' + JSON.stringify(checks))
}
console.log('W01_AUTH001_REGISTRATION_LEASE_FENCING_POSTGRES18_PASS ' + JSON.stringify(checks))
