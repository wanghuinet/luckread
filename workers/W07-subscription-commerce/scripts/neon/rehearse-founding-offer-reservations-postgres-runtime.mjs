import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reserveFoundingOfferCapacity } from '../../src/founding-offer-reservations-postgres.ts'
import { SubscriptionRuntimeError } from '../../src/subscription-runtime.ts'

const requireFromW02 = createRequire(new URL('../../../W02-identity/package.json', import.meta.url))
const { Pool } = requireFromW02('pg')
const connectionString = process.env.W07_FOUNDING_RESERVATION_POSTGRES_DATABASE_URL
if (!connectionString) throw new Error('W07_FOUNDING_RESERVATION_POSTGRES_DATABASE_URL is required')

const target = new URL(connectionString)
if (!['127.0.0.1', 'localhost', 'postgres'].includes(target.hostname) ||
    target.port !== '5432' || target.pathname !== '/luckread_schema') {
  throw new Error('Refusing to rehearse founding reservations outside disposable local PostgreSQL luckread_schema')
}

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const reportPath = process.env.W07_FOUNDING_RESERVATION_POSTGRES_REPORT ||
  resolve(scriptDirectory, '../../artifacts/neon/w07-founding-reservation-postgres-runtime-postflight.json')
const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000 })
const planId = 'plan_' + randomBytes(32).toString('hex')
const ownerId = 'creator_' + randomUUID().replaceAll('-', '')
const createdAt = new Date().toISOString()
const checks = {
  startsFromEmptySchema: false,
  concurrentFinalSeatHasExactlyOneWinner: false,
  losingConcurrentAttemptIsCapacityExhausted: false,
  capacityCountsReservationsAcrossPlanVersions: false,
  reservationRowsNeverExceedCapacity: false,
  fixtureRowsRemoved: false,
}
let failure

try {
  const initialPlans = await pool.query('SELECT COUNT(*)::integer AS count FROM membership_plans')
  assert.equal(Number(initialPlans.rows[0]?.count), 0, 'disposable PostgreSQL schema must start without membership plans')
  checks.startsFromEmptySchema = true

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      'INSERT INTO membership_plans ' +
      '(plan_id, owner_type, owner_id, current_version, status, visibility, version, created_at, updated_at) ' +
      "VALUES ($1, 'CREATOR', $2, 1, 'ACTIVE', 'PUBLIC', 1, $3::timestamptz, $3::timestamptz)",
      [planId, ownerId, createdAt],
    )
    await client.query(
      'INSERT INTO membership_plan_versions ' +
      '(plan_id, plan_version, name, tier, billing_interval, price_minor, price_mode, ' +
      'minimum_price_minor, suggested_price_minor, maximum_price_minor, offer_kind, founding_capacity, ' +
      'currency, benefits_json, trial_period_days, created_at) ' +
      "VALUES ($1, 1, 'Founding Member', 'founding', 'YEARLY', 9900, 'FIXED', NULL, NULL, NULL, " +
      "'FOUNDING', 1, 'USD', '[\"founding-badge\"]', 0, $2::timestamptz)",
      [planId, createdAt],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }

  const now = new Date()
  const attempts = await Promise.allSettled([
    reserveFoundingOfferCapacity(pool, {
      planId,
      planVersion: 1,
      subscriberId: 'user_' + randomUUID().replaceAll('-', ''),
      idempotencyKey: 'founding-seat-' + randomUUID(),
      now,
      ttlMs: 60_000,
    }),
    reserveFoundingOfferCapacity(pool, {
      planId,
      planVersion: 1,
      subscriberId: 'user_' + randomUUID().replaceAll('-', ''),
      idempotencyKey: 'founding-seat-' + randomUUID(),
      now,
      ttlMs: 60_000,
    }),
  ])
  const winners = attempts.filter((result) => result.status === 'fulfilled')
  const losers = attempts.filter((result) => result.status === 'rejected')
  assert.equal(winners.length, 1, 'exactly one concurrent buyer must reserve the final seat')
  assert.equal(losers.length, 1, 'one concurrent buyer must be rejected')
  assert.equal(winners[0].value.state, 'HELD')
  checks.concurrentFinalSeatHasExactlyOneWinner = true
  checks.losingConcurrentAttemptIsCapacityExhausted =
    losers[0].reason instanceof SubscriptionRuntimeError &&
    losers[0].reason.code === 'FOUNDING_CAPACITY_EXHAUSTED' &&
    losers[0].reason.status === 409
  assert.equal(checks.losingConcurrentAttemptIsCapacityExhausted, true)

  // Publish a second immutable version with the same lifetime capacity. The
  // HELD reservation from version 1 must still consume the only seat.
  await pool.query(
    'INSERT INTO membership_plan_versions ' +
    '(plan_id, plan_version, name, tier, billing_interval, price_minor, price_mode, ' +
    'minimum_price_minor, suggested_price_minor, maximum_price_minor, offer_kind, founding_capacity, ' +
    'currency, benefits_json, trial_period_days, created_at) ' +
    "VALUES ($1, 2, 'Founding Member Plus', 'founding_plus', 'YEARLY', NULL, 'FLEXIBLE', " +
    "500, 1200, 5000, 'FOUNDING', 1, 'USD', '[\"founding-badge\"]', 0, $2::timestamptz)",
    [planId, createdAt],
  )
  await pool.query(
    'UPDATE membership_plans SET current_version = 2, version = version + 1, updated_at = $1::timestamptz WHERE plan_id = $2',
    [new Date().toISOString(), planId],
  )
  await assert.rejects(
    reserveFoundingOfferCapacity(pool, {
      planId,
      planVersion: 2,
      subscriberId: 'user_' + randomUUID().replaceAll('-', ''),
      idempotencyKey: 'founding-seat-' + randomUUID(),
      now: new Date(),
      ttlMs: 60_000,
    }),
    (error) => error instanceof SubscriptionRuntimeError &&
      error.code === 'FOUNDING_CAPACITY_EXHAUSTED' && error.status === 409,
  )
  checks.capacityCountsReservationsAcrossPlanVersions = true

  const occupied = await pool.query(
    "SELECT COUNT(*)::integer AS count FROM membership_founding_reservations WHERE plan_id = $1 AND state IN ('HELD', 'COMMITTED')",
    [planId],
  )
  assert.equal(Number(occupied.rows[0]?.count), 1)
  checks.reservationRowsNeverExceedCapacity = true
} catch (error) {
  failure = error
} finally {
  try {
    // Plan versions are intentionally immutable, including DELETE. This is a
    // fresh disposable schema, so TRUNCATE CASCADE is the correct fixture reset
    // and leaves the later strict empty-table verifier meaningful.
    await pool.query('TRUNCATE TABLE membership_plans CASCADE')
    const [plans, versions, reservations] = await Promise.all([
      pool.query('SELECT COUNT(*)::integer AS count FROM membership_plans'),
      pool.query('SELECT COUNT(*)::integer AS count FROM membership_plan_versions'),
      pool.query('SELECT COUNT(*)::integer AS count FROM membership_founding_reservations'),
    ])
    checks.fixtureRowsRemoved =
      Number(plans.rows[0]?.count) === 0 &&
      Number(versions.rows[0]?.count) === 0 &&
      Number(reservations.rows[0]?.count) === 0
  } catch (cleanupError) {
    if (!failure) failure = cleanupError
  }
  await pool.end()
}

const report = {
  domainId: 'D1-01',
  databaseName: 'luckread_schema',
  postgresMajor: 18,
  checks,
  remoteNeonTouched: false,
  cloudflareD1Touched: false,
  businessDataImported: false,
  productionCutoverAuthorized: false,
}
await mkdir(dirname(reportPath), { recursive: true })
await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log(JSON.stringify(report, null, 2))
if (failure) throw failure
if (Object.values(checks).some((passed) => passed !== true)) {
  throw new Error('W07 founding reservation PostgreSQL 18 concurrency rehearsal incomplete')
}
