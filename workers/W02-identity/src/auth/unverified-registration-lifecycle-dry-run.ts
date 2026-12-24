import type { Pool } from 'pg'

import { resolveGlobalLayerPostgres } from '../neon/role-assignment-postgres.js'

const CANDIDATE_BATCH_SIZE = 50

export type UnverifiedRegistrationDryRunSummary = {
  enabled: boolean
  scanned: number
  eligibleL0L1: number
  excludedL2OrHigher: number
  unresolvedLayer: number
  hasMore: boolean
}

type CandidateRow = {
  id: string
  accountState: string
  emailVerified: boolean
}

function isEnabled(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}

/**
 * Read-only first rollout slice. It never claims, mutates, sends mail, or
 * deletes identities. Missing/malformed feature flags remain disabled.
 * Only aggregate counts leave this module; candidate identifiers stay local.
 */
export async function runUnverifiedRegistrationLifecycleDryRun(
  pool: Pool,
  featureFlag: unknown,
): Promise<UnverifiedRegistrationDryRunSummary> {
  if (!isEnabled(featureFlag)) {
    return {
      enabled: false,
      scanned: 0,
      eligibleL0L1: 0,
      excludedL2OrHigher: 0,
      unresolvedLayer: 0,
      hasMore: false,
    }
  }

  const clock = await pool.query<{ databaseNow: Date | string }>(
    'SELECT NOW() AS "databaseNow"',
  )
  const databaseNow = clock.rows[0]?.databaseNow
  const databaseNowMs = databaseNow instanceof Date ? databaseNow.getTime() : Date.parse(databaseNow ?? '')
  if (!Number.isFinite(databaseNowMs)) {
    throw new Error('W02_REGISTRATION_LIFECYCLE_DATABASE_CLOCK_UNAVAILABLE')
  }
  const now = new Date(databaseNowMs).toISOString()

  const candidates = await pool.query<CandidateRow>(
    'SELECT id, account_state AS "accountState", email_verified AS "emailVerified" ' +
      'FROM "user" ' +
      "WHERE account_state = 'PENDING_VERIFICATION' AND email_verified = FALSE " +
      'AND created_at <= $1::timestamptz - INTERVAL \'30 days\' ' +
      'ORDER BY created_at ASC, id ASC LIMIT $2',
    [now, CANDIDATE_BATCH_SIZE + 1],
  )

  const hasMore = candidates.rows.length > CANDIDATE_BATCH_SIZE
  const bounded = candidates.rows.slice(0, CANDIDATE_BATCH_SIZE)
  let eligibleL0L1 = 0
  let excludedL2OrHigher = 0
  let unresolvedLayer = 0

  for (const candidate of bounded) {
    if (candidate.accountState !== 'PENDING_VERIFICATION' || candidate.emailVerified !== false) {
      unresolvedLayer += 1
      continue
    }
    try {
      const resolution = await resolveGlobalLayerPostgres(
        pool,
        candidate.id,
        candidate.accountState,
        now,
      )
      if (resolution.decision !== 'ALLOW' || typeof resolution.layer !== 'string') {
        unresolvedLayer += 1
      } else if (resolution.layer === 'L0' || resolution.layer === 'L1') {
        eligibleL0L1 += 1
      } else {
        excludedL2OrHigher += 1
      }
    } catch {
      unresolvedLayer += 1
    }
  }

  return {
    enabled: true,
    scanned: bounded.length,
    eligibleL0L1,
    excludedL2OrHigher,
    unresolvedLayer,
    hasMore,
  }
}
