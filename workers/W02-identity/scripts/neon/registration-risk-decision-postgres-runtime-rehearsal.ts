import { createHmac, randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import {
  createPostgresRegistrationOperationStore,
  RegistrationOperationStoreError,
} from '../../src/neon/registration-operation-postgres.js'
import { createPostgresRegistrationRollbackStore } from '../../src/neon/registration-rollback-postgres.js'
import { RegistrationRollbackStoreError } from '../../src/auth/registration-rollback-store.js'
import { consumeEmailVerificationSendBudget } from '../../src/neon/email-verification-send-budget-postgres.js'
import { consumeGlobalRegistrationBudget } from '../../src/neon/registration-global-budget-postgres.js'
import { runRegistrationRecoveryProcessRehearsal } from './registration-recovery-process-postgres-runtime-rehearsal.js'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const databaseUrl = process.env.W02_SCHEMA_DATABASE_URL
assert(databaseUrl, 'W02_SCHEMA_DATABASE_URL is required for the disposable PostgreSQL rehearsal')
const parsed = new URL(databaseUrl)
assert(
  (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
  parsed.port === '5432' &&
  parsed.pathname === '/luckread_schema',
  'risk-decision runtime rehearsal is restricted to the disposable local luckread_schema database',
)

const pool = new Pool({ connectionString: databaseUrl, max: 12 })
const sameFingerprintRaceKey = 'registration-same-fingerprint-race:' + randomUUID()
const conflictingFingerprintRaceKey = 'registration-conflicting-fingerprint-race:' + randomUUID()
let sameFingerprintRaceStarted = false
let conflictingFingerprintRaceStarted = false
const operationId = randomUUID()
const deniedRetryOperationId = randomUUID()
const ambiguousRetryOperationId = randomUUID()
const quotaDeniedOperationId = randomUUID()
const indeterminateOperationId = randomUUID()
const identityRecoveryOperationId = randomUUID()
const identityRecoveryUserId = 'w02-recovery-user-' + randomUUID()
const emailRaceAddress = 'same-email-race-' + randomUUID() + '@example.invalid'
const emailRaceUserIds = [randomUUID(), randomUUID()] as const
const emailRaceUsernames = ['race-winner-a-' + randomUUID().slice(0, 8), 'race-winner-b-' + randomUUID().slice(0, 8)] as const
let emailRaceStarted = false
let identityRecoveryUserCreated = false
let operationCreated = false
let deniedRetryOperationCreated = false
let ambiguousRetryOperationCreated = false
let quotaDeniedOperationCreated = false
let indeterminateOperationCreated = false
let identityRecoveryOperationCreated = false
let emailBudgetKey: string | undefined

try {
  const store = createPostgresRegistrationOperationStore(pool)

  // The pool is sized to the 12-way fan-out so every contender can reach PostgreSQL concurrently.
  // Real PostgreSQL unique-index contention: twelve independent pool clients
  // reserve the same previously absent idempotency key with the same payload.
  // Exactly one request may own generation 1; all other callers must observe
  // the committed operation as IN_PROGRESS, never create parallel operations.
  sameFingerprintRaceStarted = true
  const sameFingerprintRaceSettled = await Promise.allSettled(
    Array.from({ length: 12 }, () => store.reserve({
      operationId: randomUUID(),
      scope: 'ACCOUNT_REGISTRATION',
      endpoint: 'authRegister',
      idempotencyKey: sameFingerprintRaceKey,
      requestFingerprint: 'hmac-sha256:k1:' + '1'.repeat(64),
      leaseSeconds: 90,
      retentionHours: 24,
    })),
  )
  const sameFingerprintRace = sameFingerprintRaceSettled.map((item) => {
    if (item.status === 'rejected') throw item.reason
    return item.value
  })
  const sameFingerprintAcquired = sameFingerprintRace.filter((item) => item.kind === 'ACQUIRED')
  const sameFingerprintInProgress = sameFingerprintRace.filter((item) => item.kind === 'IN_PROGRESS')
  const sameFingerprintRaceRow = await pool.query<{ operation_id: string; lease_generation: string }>(
    'SELECT operation_id, lease_generation::text FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3',
    ['ACCOUNT_REGISTRATION', 'authRegister', sameFingerprintRaceKey],
  )
  assert(
    sameFingerprintAcquired.length === 1 && sameFingerprintInProgress.length === 11 &&
    sameFingerprintRaceRow.rowCount === 1 && Number(sameFingerprintRaceRow.rows[0]?.lease_generation) === 1,
    'same-fingerprint concurrent first reservations must create exactly one durable operation and one initial lease',
  )

  // Race different canonical payload fingerprints against a second absent key.
  // The unique-index winner is nondeterministic, but exactly one payload may
  // acquire the key; every other payload must receive KEY_CONFLICT.
  conflictingFingerprintRaceStarted = true
  const conflictingFingerprintRaceSettled = await Promise.allSettled(
    Array.from({ length: 12 }, (_, index) => store.reserve({
      operationId: randomUUID(),
      scope: 'ACCOUNT_REGISTRATION',
      endpoint: 'authRegister',
      idempotencyKey: conflictingFingerprintRaceKey,
      requestFingerprint: 'hmac-sha256:k1:' + (index + 1).toString(16).padStart(64, '0'),
      leaseSeconds: 90,
      retentionHours: 24,
    })),
  )
  const conflictingFingerprintRace = conflictingFingerprintRaceSettled.map((item) => {
    if (item.status === 'rejected') throw item.reason
    return item.value
  })
  const conflictingFingerprintAcquired = conflictingFingerprintRace.filter((item) => item.kind === 'ACQUIRED')
  const conflictingFingerprintRejected = conflictingFingerprintRace.filter((item) => item.kind === 'KEY_CONFLICT')
  const conflictingFingerprintRaceRow = await pool.query<{ operation_id: string; request_fingerprint: string }>(
    'SELECT operation_id, request_fingerprint FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3',
    ['ACCOUNT_REGISTRATION', 'authRegister', conflictingFingerprintRaceKey],
  )
  assert(
    conflictingFingerprintAcquired.length === 1 && conflictingFingerprintRejected.length === 11 &&
    conflictingFingerprintRaceRow.rowCount === 1,
    'different-fingerprint concurrent first reservations must admit exactly one payload and reject eleven key conflicts',
  )
  const reservation = await store.reserve({
    operationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: 'risk-decision-rehearsal:' + randomUUID(),
    requestFingerprint: 'hmac-sha256:k1:' + 'a'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(reservation.kind === 'ACQUIRED', 'registration operation must acquire a fenced lease')
  operationCreated = true

  const decision = {
    operationId: reservation.operationId,
    generation: reservation.generation,
    leaseToken: reservation.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'ALLOW' as const,
    reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'],
    expiresInSeconds: 900,
  }

  let staleLeaseRejected = false
  try {
    await store.recordRiskDecision({
      ...decision,
      leaseToken: '00000000-0000-4000-8000-000000000099',
    })
  } catch (error) {
    if (error instanceof RegistrationOperationStoreError && error.code === 'FENCED') {
      staleLeaseRejected = true
    } else {
      throw error
    }
  }
  assert(staleLeaseRejected, 'risk decision writes with a stale lease token must be fenced')

  await store.recordRiskDecision(decision)
  await store.recordRiskDecision(decision)

  let conflictingDecisionRejected = false
  try {
    await store.recordRiskDecision({
      ...decision,
      decisionId: randomUUID(),
      outcome: 'DENY',
      reasonCodes: ['TURNSTILE_CHALLENGE_REJECTED'],
    })
  } catch (error) {
    if (error instanceof RegistrationOperationStoreError && error.code === 'FENCED') {
      conflictingDecisionRejected = true
    } else {
      throw error
    }
  }
  assert(conflictingDecisionRejected, 'a lease generation must not accept a conflicting second risk decision')

  const result = await pool.query<{
    decision_id: string
    operation_id: string
    lease_generation: string
    policy_version: string
    outcome: string
    reason_codes: string[]
    decided_at: Date
    expires_at: Date
  }>(
    'SELECT decision_id::text, operation_id, lease_generation::text, policy_version, outcome, reason_codes, decided_at, expires_at ' +
    'FROM auth_registration_risk_decisions WHERE decision_id = $1::uuid',
    [decision.decisionId],
  )
  assert(result.rowCount === 1, 'exactly one durable risk decision must exist for the accepted lease')
  const row = result.rows[0]
  assert(row.operation_id === operationId, 'risk decision must reference its owning registration operation')
  assert(Number(row.lease_generation) === reservation.generation, 'risk decision must preserve the fenced lease generation')
  assert(row.policy_version === decision.policyVersion && row.outcome === 'ALLOW', 'risk decision policy and outcome must persist')
  assert(JSON.stringify(row.reason_codes) === JSON.stringify(decision.reasonCodes), 'risk reason codes must persist exactly')
  assert(row.expires_at.getTime() > row.decided_at.getTime(), 'risk decision expiry must follow database decision time')
  assert(!JSON.stringify(row).includes('203.0.113') && !JSON.stringify(row).includes('@'), 'risk journal must not contain raw IP or email values')

  const deniedRetryKey = 'risk-decision-retry-denied:' + randomUUID()
  const deniedFirst = await store.reserve({
    operationId: deniedRetryOperationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: deniedRetryKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'b'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(deniedFirst.kind === 'ACQUIRED', 'a rejected-challenge operation must initially acquire its lease')
  deniedRetryOperationCreated = true
  const deniedDecision = {
    operationId: deniedFirst.operationId,
    generation: deniedFirst.generation,
    leaseToken: deniedFirst.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'DENY' as const,
    reasonCodes: ['TURNSTILE_CHALLENGE_REJECTED'],
    expiresInSeconds: 900,
  }
  await store.recordRiskDecision(deniedDecision)
  await store.fail({
    operationId: deniedFirst.operationId,
    generation: deniedFirst.generation,
    leaseToken: deniedFirst.leaseToken,
    failureCode: 'REGISTRATION_RISK_DENIED',
  })
  const deniedRetryAttempts = await Promise.all(
    Array.from({ length: 8 }, () => store.reserve({
      operationId: randomUUID(),
      scope: 'ACCOUNT_REGISTRATION',
      endpoint: 'authRegister',
      idempotencyKey: deniedRetryKey,
      requestFingerprint: 'hmac-sha256:k1:' + 'b'.repeat(64),
      leaseSeconds: 90,
      retentionHours: 24,
    })),
  )
  const deniedRetryAcquisitions = deniedRetryAttempts.filter((attempt) => attempt.kind === 'ACQUIRED')
  const deniedRetryInProgress = deniedRetryAttempts.filter((attempt) => attempt.kind === 'IN_PROGRESS')
  const deniedRetryWinner = deniedRetryAcquisitions[0]
  const deniedRiskAllowsImmediateFreshChallengeRetry = deniedRetryAcquisitions.length === 1 &&
    deniedRetryInProgress.length === 7 &&
    deniedRetryWinner?.kind === 'ACQUIRED' &&
    deniedRetryWinner.operationId === deniedFirst.operationId &&
    deniedRetryWinner.generation === deniedFirst.generation + 1 &&
    deniedRetryWinner.state === 'IN_PROGRESS' &&
    deniedRetryWinner.leaseToken !== deniedFirst.leaseToken
  assert(deniedRiskAllowsImmediateFreshChallengeRetry, 'after durable DENY, exactly one concurrent fresh-challenge retry must acquire the next fenced generation')

  let staleDeniedLeaseStillFenced = false
  try {
    await store.fail({
      operationId: deniedFirst.operationId,
      generation: deniedFirst.generation,
      leaseToken: deniedFirst.leaseToken,
      failureCode: 'STALE_DENIED_LEASE_REPLAY',
    })
  } catch (error) {
    if (error instanceof RegistrationOperationStoreError && error.code === 'FENCED') {
      staleDeniedLeaseStillFenced = true
    } else {
      throw error
    }
  }
  assert(staleDeniedLeaseStillFenced, 'the previous denied lease must remain fenced after a newer retry generation wins')

  assert(deniedRetryWinner?.kind === 'ACQUIRED', 'exactly one fresh-challenge retry lease must be acquired')
  await store.recordRiskDecision({
    operationId: deniedRetryWinner.operationId,
    generation: deniedRetryWinner.generation,
    leaseToken: deniedRetryWinner.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'ALLOW',
    reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'],
    expiresInSeconds: 900,
  })
  const retryDecisionHistory = await pool.query<{ lease_generation: string; outcome: string }>(
    'SELECT lease_generation::text, outcome FROM auth_registration_risk_decisions WHERE operation_id = $1 ORDER BY lease_generation',
    [deniedRetryOperationId],
  )
  const riskDecisionHistoryAppendOnlyAfterRetry = retryDecisionHistory.rowCount === 2 &&
    Number(retryDecisionHistory.rows[0]?.lease_generation) === deniedFirst.generation &&
    retryDecisionHistory.rows[0]?.outcome === 'DENY' &&
    Number(retryDecisionHistory.rows[1]?.lease_generation) === deniedRetryWinner.generation &&
    retryDecisionHistory.rows[1]?.outcome === 'ALLOW'
  assert(riskDecisionHistoryAppendOnlyAfterRetry, 'the rejected generation must remain immutable while the retry records a separate ALLOW decision');


  const ambiguousRetryKey = 'risk-decision-retry-ambiguous:' + randomUUID()
  const ambiguousFirst = await store.reserve({
    operationId: ambiguousRetryOperationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: ambiguousRetryKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'c'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(ambiguousFirst.kind === 'ACQUIRED', 'an ambiguous identity failure operation must initially acquire its lease')
  ambiguousRetryOperationCreated = true
  await store.recordRiskDecision({
    operationId: ambiguousFirst.operationId,
    generation: ambiguousFirst.generation,
    leaseToken: ambiguousFirst.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'ALLOW',
    reasonCodes: ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'],
    expiresInSeconds: 900,
  })
  await store.fail({
    operationId: ambiguousFirst.operationId,
    generation: ambiguousFirst.generation,
    leaseToken: ambiguousFirst.leaseToken,
    failureCode: 'IDENTITY_PREPARATION_FAILED',
  })
  const ambiguousRetry = await store.reserve({
    operationId: randomUUID(),
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: ambiguousRetryKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'c'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  const ambiguousIdentityFailureRemainsFenced = ambiguousRetry.kind === 'IN_PROGRESS'
  assert(ambiguousIdentityFailureRemainsFenced, 'a failure after an ALLOW risk decision must not release its original lease because identity materialization may be ambiguous')

  const quotaDeniedKey = 'risk-decision-retry-quota-denied:' + randomUUID()
  const quotaDeniedFirst = await store.reserve({
    operationId: quotaDeniedOperationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: quotaDeniedKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'd'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(quotaDeniedFirst.kind === 'ACQUIRED', 'a global-quota-denied operation must initially acquire its lease')
  quotaDeniedOperationCreated = true
  await store.recordRiskDecision({
    operationId: quotaDeniedFirst.operationId,
    generation: quotaDeniedFirst.generation,
    leaseToken: quotaDeniedFirst.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-global-budget-rehearsal.v1',
    outcome: 'DENY',
    reasonCodes: ['GLOBAL_REGISTRATION_BUDGET_EXCEEDED'],
    expiresInSeconds: 900,
  })
  await store.fail({
    operationId: quotaDeniedFirst.operationId,
    generation: quotaDeniedFirst.generation,
    leaseToken: quotaDeniedFirst.leaseToken,
    failureCode: 'GLOBAL_REGISTRATION_BUDGET_EXCEEDED',
  })
  const quotaDeniedRetry = await store.reserve({
    operationId: randomUUID(),
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: quotaDeniedKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'd'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  const globalBudgetDenialRemainsFenced = quotaDeniedRetry.kind === 'IN_PROGRESS'
  assert(globalBudgetDenialRemainsFenced, 'global quota denial must retain its lease to prevent immediate retry churn')

  const indeterminateKey = 'risk-decision-retry-indeterminate:' + randomUUID()
  const indeterminateFirst = await store.reserve({
    operationId: indeterminateOperationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: indeterminateKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'e'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(indeterminateFirst.kind === 'ACQUIRED', 'a provider-indeterminate operation must initially acquire its lease')
  indeterminateOperationCreated = true
  await store.recordRiskDecision({
    operationId: indeterminateFirst.operationId,
    generation: indeterminateFirst.generation,
    leaseToken: indeterminateFirst.leaseToken,
    decisionId: randomUUID(),
    policyVersion: 'registration-abuse-2026-12-20.v1',
    outcome: 'INDETERMINATE',
    reasonCodes: ['TURNSTILE_SITEVERIFY_UNAVAILABLE'],
    expiresInSeconds: 900,
  })
  await store.fail({
    operationId: indeterminateFirst.operationId,
    generation: indeterminateFirst.generation,
    leaseToken: indeterminateFirst.leaseToken,
    failureCode: 'TURNSTILE_SITEVERIFY_UNAVAILABLE',
  })
  const indeterminateRetry = await store.reserve({
    operationId: randomUUID(),
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: indeterminateKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'e'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  const providerUnavailableRemainsFenced = indeterminateRetry.kind === 'IN_PROGRESS'
  assert(providerUnavailableRemainsFenced, 'Siteverify unavailability must retain its lease and use backoff instead of immediate retry')
 
  // Exercise the durable identity journal across real PostgreSQL transactions and a new lease owner.
  const identityRecoveryKey = 'identity-recovery:' + randomUUID()
  const identityRecoveryFirst = await store.reserve({
    operationId: identityRecoveryOperationId,
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: identityRecoveryKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'f'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  assert(identityRecoveryFirst.kind === 'ACQUIRED', 'identity recovery operation must acquire its initial lease')
  identityRecoveryOperationCreated = true
  await pool.query(
    'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, FALSE, clock_timestamp(), clock_timestamp())',
    [identityRecoveryUserId, 'REG-S2 recovery rehearsal', identityRecoveryUserId + '@example.invalid'],
  )
  identityRecoveryUserCreated = true
  await store.recordIdentityMaterialized({
    operationId: identityRecoveryFirst.operationId,
    generation: identityRecoveryFirst.generation,
    leaseToken: identityRecoveryFirst.leaseToken,
    identityId: identityRecoveryUserId,
  })
  const journaledIdentity = await pool.query<{ state: string; identity_id: string }>(
    'SELECT state, identity_id FROM auth_registration_operations WHERE operation_id = $1',
    [identityRecoveryOperationId],
  )
  assert(journaledIdentity.rowCount === 1 && journaledIdentity.rows[0]?.state === 'IDENTITY_CREATED', 'identity materialization must be committed in the operation journal')
  assert(Boolean(journaledIdentity.rows[0]?.identity_id), 'the committed identity journal must contain the immutable W02 user ID')
  await pool.query(
    'UPDATE auth_registration_operations SET lease_expires_at = clock_timestamp() - interval \'1 second\' WHERE operation_id = $1',
    [identityRecoveryOperationId],
  )
  const identityRecoveryNext = await store.reserve({
    operationId: randomUUID(),
    scope: 'ACCOUNT_REGISTRATION',
    endpoint: 'authRegister',
    idempotencyKey: identityRecoveryKey,
    requestFingerprint: 'hmac-sha256:k1:' + 'f'.repeat(64),
    leaseSeconds: 90,
    retentionHours: 24,
  })
  const identityRecoveryReusedJournal = identityRecoveryNext.kind === 'ACQUIRED' &&
    identityRecoveryNext.state === 'IDENTITY_CREATED' &&
    identityRecoveryNext.generation === identityRecoveryFirst.generation + 1 &&
    identityRecoveryNext.identityId === journaledIdentity.rows[0]?.identity_id &&
    identityRecoveryNext.leaseToken !== identityRecoveryFirst.leaseToken
  assert(identityRecoveryReusedJournal, 'a new fenced lease owner must recover the exact journaled identity ID without creating a new identity')
  let staleIdentityOwnerFenced = false
  try {
    await store.recordIdentityMaterialized({
      operationId: identityRecoveryFirst.operationId,
      generation: identityRecoveryFirst.generation,
      leaseToken: identityRecoveryFirst.leaseToken,
      identityId: journaledIdentity.rows[0]!.identity_id,
    })
  } catch (error) {
    if (error instanceof RegistrationOperationStoreError && error.code === 'FENCED') staleIdentityOwnerFenced = true
    else throw error
  }
  assert(staleIdentityOwnerFenced, 'the previous lease owner must not mutate the journal after a new generation takes ownership')

  await pool.query("DELETE FROM auth_registration_global_budgets WHERE budget_name IN ('minute', 'hour', 'day')")
  const globalBudgetPolicy = {
    REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION: 'registration-global-budget-rehearsal.v1',
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '1000',
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '2000',
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: '3000',
  }
  const firstGlobalBudget = await consumeGlobalRegistrationBudget(pool, globalBudgetPolicy)
  const secondGlobalBudget = await consumeGlobalRegistrationBudget(pool, globalBudgetPolicy)
  assert(firstGlobalBudget && secondGlobalBudget, 'global registration budget must allow requests below disposable rehearsal caps')

  const readGlobalBudgetRows = async () => pool.query<{ budget_name: string; request_count: number; max_requests: number }>(
    "SELECT budget_name, request_count, max_requests FROM auth_registration_global_budgets WHERE budget_name = ANY($1::text[]) ORDER BY budget_name",
    [['day', 'hour', 'minute']],
  )
  const initialGlobalBudgetRows = await readGlobalBudgetRows()
  assert(initialGlobalBudgetRows.rowCount === 3, 'all three global budget windows must persist')
  assert(initialGlobalBudgetRows.rows.every((row) => Number(row.request_count) === 2), 'global budget counters must be shared and incremented')

  // Force the hourly cap to its current spend. The minute upsert runs first,
  // but the later hourly denial must roll it back in the same transaction.
  const hourlyCapPolicy = {
    ...globalBudgetPolicy,
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '100',
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '2',
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: '100',
  }
  const hourlyCapAttempt = await consumeGlobalRegistrationBudget(pool, hourlyCapPolicy)
  assert(!hourlyCapAttempt, 'the hourly global cap must deny a request at its exact limit')
  const afterHourlyRollback = await readGlobalBudgetRows()
  assert(afterHourlyRollback.rows.every((row) => Number(row.request_count) === 2), 'hourly denial must roll back earlier minute increments and preserve all counters')

  // Contend across many W02 request tasks. The existing two spends plus exactly
  // three newly accepted requests must equal the five-request minute cap.
  const concurrentPolicy = {
    ...globalBudgetPolicy,
    REGISTRATION_GLOBAL_BUDGET_PER_MINUTE: '5',
    REGISTRATION_GLOBAL_BUDGET_PER_HOUR: '7',
    REGISTRATION_GLOBAL_BUDGET_PER_DAY: '9',
  }
  const concurrentResults = await Promise.all(
    Array.from({ length: 12 }, () => consumeGlobalRegistrationBudget(pool, concurrentPolicy)),
  )
  const concurrentAllowed = concurrentResults.filter(Boolean).length
  const concurrentDenied = concurrentResults.length - concurrentAllowed
  assert(concurrentAllowed === 3 && concurrentDenied === 9, 'concurrent requests must stop exactly at the shared minute cap')
  const concurrentGlobalBudgetRows = await readGlobalBudgetRows()
  assert(concurrentGlobalBudgetRows.rows.every((row) => Number(row.request_count) === 5), 'concurrent counter values must equal accepted spends without exceeding any configured window')
  assert(concurrentGlobalBudgetRows.rows.every((row) => Number(row.request_count) <= Number(row.max_requests)), 'no concurrent window counter may exceed its stored cap')
  const syntheticEmail = 'email-budget-' + randomUUID() + '@example.test'
  emailBudgetKey = 'hmac-sha256:k1:' + createHmac('sha256', 'disposable-runtime-rehearsal-only')
    .update(syntheticEmail.toLowerCase()).digest('hex')
  const firstEmailBudget = await consumeEmailVerificationSendBudget(pool, emailBudgetKey, 'email-verification-send-2026-12-20.v1')
  const repeatedEmailBudget = await consumeEmailVerificationSendBudget(pool, emailBudgetKey, 'email-verification-send-2026-12-20.v1')
  assert(firstEmailBudget, 'first verification email attempt must consume the durable budget')
  assert(!repeatedEmailBudget, 'immediate resend must be denied by the durable cooldown')
  const emailBudgetRows = await pool.query<{
    email_key: string; policy_version: string; hour_send_count: number; day_send_count: number
  }>(
    'SELECT email_key, policy_version, hour_send_count, day_send_count FROM auth_email_verification_send_budgets WHERE email_key = $1',
    [emailBudgetKey],
  )
  assert(emailBudgetRows.rowCount === 1, 'exactly one durable email budget row must exist')
  assert(emailBudgetRows.rows[0]?.policy_version === 'email-verification-send-2026-12-20.v1', 'email budget policy version must persist')
  assert(Number(emailBudgetRows.rows[0]?.hour_send_count) === 1, 'denied resend must not increment hourly spend')
  assert(Number(emailBudgetRows.rows[0]?.day_send_count) === 1, 'denied resend must not increment daily spend')
  assert(!JSON.stringify(emailBudgetRows.rows[0]).includes(syntheticEmail), 'email budget table must not persist the raw email')

  // Two independent PostgreSQL clients race to create different W02 identities
  // for the same previously absent email, using distinct usernames and IDs.
  // This isolates the database uniqueness boundary from idempotency-key races.
  emailRaceStarted = true
  const emailRaceAttempts = await Promise.allSettled(emailRaceUserIds.map((userId, index) =>
    pool.query(
      'INSERT INTO "user" (id, name, email, email_verified, username, account_state, created_at, updated_at) ' +
      'VALUES ($1, $2, $3, FALSE, $4, $5, clock_timestamp(), clock_timestamp())',
      [userId, 'REG-S2 email race rehearsal', emailRaceAddress, emailRaceUsernames[index], 'PENDING_VERIFICATION'],
    ),
  ))
  const emailRaceWinners = emailRaceAttempts
    .map((attempt, index) => ({ attempt, index }))
    .filter((item) => item.attempt.status === 'fulfilled')
  const emailRaceLosers = emailRaceAttempts
    .map((attempt, index) => ({ attempt, index }))
    .filter((item) => item.attempt.status === 'rejected')
  assert(
    emailRaceWinners.length === 1 && emailRaceLosers.length === 1 &&
    emailRaceLosers[0]?.attempt.status === 'rejected' &&
    (emailRaceLosers[0].attempt.reason as { code?: string })?.code === '23505',
    'different identity IDs and usernames racing for one email must produce exactly one insert and one PostgreSQL unique violation',
  )
  const emailRaceWinnerIndex = emailRaceWinners[0]!.index
  const emailRaceLoserIndex = emailRaceLosers[0]!.index
  const emailRaceWinnerId = emailRaceUserIds[emailRaceWinnerIndex]!
  const emailRaceLoserId = emailRaceUserIds[emailRaceLoserIndex]!
  const emailRaceWinnerUsername = emailRaceUsernames[emailRaceWinnerIndex]!
  const emailRaceLoserUsername = emailRaceUsernames[emailRaceLoserIndex]!
  const rollbackStore = createPostgresRegistrationRollbackStore(pool)

  // Cleanup for the losing, never-created ID must be a harmless no-op.
  await rollbackStore.rollback({
    userId: emailRaceLoserId,
    email: emailRaceAddress,
    username: emailRaceLoserUsername,
  })

  // A losing request cannot roll back the winner with mismatched ownership data.
  let crossRequestRollbackFenced = false
  try {
    await rollbackStore.rollback({
      userId: emailRaceWinnerId,
      email: emailRaceAddress,
      username: emailRaceLoserUsername,
    })
  } catch (error) {
    if (error instanceof RegistrationRollbackStoreError && error.code === 'PRECONDITION_FAILED') {
      crossRequestRollbackFenced = true
    } else {
      throw error
    }
  }
  assert(crossRequestRollbackFenced, 'a losing request must not roll back the winning identity using mismatched ownership attributes')
  const emailRaceSurvivor = await pool.query<{ id: string; email: string; username: string; account_state: string }>(
    'SELECT id, email, username, account_state FROM "user" WHERE email = $1',
    [emailRaceAddress],
  )
  assert(
    emailRaceSurvivor.rowCount === 1 &&
    emailRaceSurvivor.rows[0]?.id === emailRaceWinnerId &&
    emailRaceSurvivor.rows[0]?.username === emailRaceWinnerUsername &&
    emailRaceSurvivor.rows[0]?.account_state === 'PENDING_VERIFICATION',
    'the winning pending identity must survive losing-request cleanup and a cross-request rollback attempt',
  )

  const processRestartConsentRecovery = await runRegistrationRecoveryProcessRehearsal(databaseUrl)

  console.log(JSON.stringify({
    status: 'W02_REGISTRATION_RISK_DECISION_RUNTIME_REHEARSAL_PASS',
    sameFingerprintRaceAttempts: sameFingerprintRace.length,
    sameFingerprintRaceAcquired: sameFingerprintAcquired.length,
    sameFingerprintRaceInProgress: sameFingerprintInProgress.length,
    sameFingerprintRaceSingleRow: sameFingerprintRaceRow.rowCount === 1,
    conflictingFingerprintRaceAttempts: conflictingFingerprintRace.length,
    conflictingFingerprintRaceAcquired: conflictingFingerprintAcquired.length,
    conflictingFingerprintRaceRejected: conflictingFingerprintRejected.length,
    conflictingFingerprintRaceSingleRow: conflictingFingerprintRaceRow.rowCount === 1,
    emailRaceAttempts: emailRaceAttempts.length,
    emailRaceWinnerCount: emailRaceWinners.length,
    emailRaceUniqueConflictCount: emailRaceLosers.length,
    emailRaceCrossRequestRollbackFenced: crossRequestRollbackFenced,
    emailRaceWinningIdentityPreserved: emailRaceSurvivor.rowCount === 1,
    operationId,
    generation: reservation.generation,
    durableDecisionCount: result.rowCount,
    staleLeaseRejected,
    conflictingDecisionRejected,
    deniedRiskAllowsImmediateFreshChallengeRetry,
    deniedRetryConcurrentAttempts: deniedRetryAttempts.length,
    deniedRetryConcurrentAcquisitions: deniedRetryAcquisitions.length,
    deniedRetryConcurrentInProgress: deniedRetryInProgress.length,
    staleDeniedLeaseStillFenced,
    riskDecisionHistoryAppendOnlyAfterRetry,
    ambiguousIdentityFailureRemainsFenced,
    globalBudgetDenialRemainsFenced,
    providerUnavailableRemainsFenced,
    identityRecoveryReusedJournal,
    processRestartConsentRecovery,
    identityRecoveryGeneration: identityRecoveryNext.kind === 'ACQUIRED' ? identityRecoveryNext.generation : null,
    staleIdentityOwnerFenced,
    rawSignalsPersisted: false,
    firstEmailBudgetAllowed: firstEmailBudget,
    immediateEmailResendDenied: !repeatedEmailBudget,
    globalBudgetWindows: concurrentGlobalBudgetRows.rowCount,
    globalBudgetInitialCount: 2,
    globalBudgetHourlyRollbackVerified: !hourlyCapAttempt,
    globalBudgetConcurrentAttempts: concurrentResults.length,
    globalBudgetConcurrentAllowed: concurrentAllowed,
    globalBudgetConcurrentDenied: concurrentDenied,
    globalBudgetFinalRequestCount: Number(concurrentGlobalBudgetRows.rows.find((row) => row.budget_name === 'minute')?.request_count ?? 0),
  }))
} finally {
  if (emailRaceStarted) {
    await pool.query('DELETE FROM "user" WHERE id = ANY($1::text[])', [emailRaceUserIds])
  }
  if (sameFingerprintRaceStarted) {
    await pool.query('DELETE FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3', ['ACCOUNT_REGISTRATION', 'authRegister', sameFingerprintRaceKey])
  }
  if (conflictingFingerprintRaceStarted) {
    await pool.query('DELETE FROM auth_registration_operations WHERE idempotency_scope = $1 AND endpoint = $2 AND idempotency_key = $3', ['ACCOUNT_REGISTRATION', 'authRegister', conflictingFingerprintRaceKey])
  }
  await pool.query("DELETE FROM auth_registration_global_budgets WHERE budget_name IN ('minute', 'hour', 'day')")
  if (emailBudgetKey) {
    await pool.query('DELETE FROM auth_email_verification_send_budgets WHERE email_key = $1', [emailBudgetKey])
  }
  if (deniedRetryOperationCreated) {
    await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [deniedRetryOperationId])
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [deniedRetryOperationId])
  }
  if (ambiguousRetryOperationCreated) {
    await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [ambiguousRetryOperationId])
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [ambiguousRetryOperationId])
  }
  if (quotaDeniedOperationCreated) {
    await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [quotaDeniedOperationId])
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [quotaDeniedOperationId])
  }
  if (identityRecoveryOperationCreated) {
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [identityRecoveryOperationId])
  }
  if (identityRecoveryUserCreated) {
    await pool.query('DELETE FROM "user" WHERE id = $1', [identityRecoveryUserId])
  }
  if (indeterminateOperationCreated) {
    await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [indeterminateOperationId])
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [indeterminateOperationId])
  }
  if (operationCreated) {
    await pool.query('DELETE FROM auth_registration_risk_decisions WHERE operation_id = $1', [operationId])
    await pool.query('DELETE FROM auth_registration_operations WHERE operation_id = $1', [operationId])
  }
  await pool.end()
}
