import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { isExactRenewalMandateActivePostgres } from './payment-method-read-store-postgres.js'

type DueSubscriptionRow = {
  subscription_id: string
  subscriber_id: string
  creator_id: string | null
  status: string
  current_period_end: string
  trial_ends_at: string | null
}

type DueGrantRow = {
  grant_id: string
  subject_id: string
  beneficiary_id: string
  owner_type: string
  owner_id: string
  source_type: string
  source_id: string
  entitlement_key: string
  resource_scope_type: string
  resource_scope_id: string
  status: string
  version: number
  effective_at: string
  expires_at: string | null
}

export type SubscriptionGrantExpiryResult = Readonly<{
  scanned: number
  expiredSubscriptions: number
  expiredGrants: number
  pendingRenewal: number
  reconciliationRequired: number
}>

const TERMINAL = new Set(['EXPIRED', 'REVOKED', 'REFUNDED'])
const EXPIRABLE = new Set(['PENDING', 'ACTIVE', 'SUSPENDED'])

function canonicalNow(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error('W07_SUBSCRIPTION_EXPIRY_INVALID_TIME')
  }
  return value.toISOString()
}

async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(value)),
  )
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function hasUnresolvedRenewal(
  financePool: W07WebhookPostgresPool,
  subscriptionId: string,
): Promise<boolean> {
  const result = await financePool.query<{ cycle_id: string } & Record<string, unknown>>(
    "SELECT cycle_id FROM subscription_renewal_cycles WHERE subscription_id = $1 AND (" +
    "state IN ('SUBMITTING','SUBMITTED','RECONCILIATION_REQUIRED') OR " +
    "(state = 'SUCCEEDED' AND subscription_sync_state = 'PENDING') OR " +
    "(state = 'FAILED' AND payment_id IS NOT NULL AND (provider_response_status IS NULL OR provider_response_status NOT IN ('failed','cancelled','expired','cancelled_post_capture')))) " +
    'ORDER BY updated_at DESC, cycle_id ASC LIMIT 1',
    [subscriptionId],
  )
  if (result.rows.length > 0) return true

  // A confirmed failure may still be retried with the exact same active
  // mandate. Do not expire its subscription while that bounded retry path
  // remains eligible; the renewal runtime caps attempts at twenty.
  const retryable = await financePool.query<{
    merchant_id: string
    subscriber_id: string
    payment_method_id: string | null
    mandate_record_id: string | null
    attempt_number: number
  } & Record<string, unknown>>(
    "SELECT merchant_id, subscriber_id, payment_method_id, mandate_record_id, " +
    "attempt_number::double precision AS attempt_number FROM subscription_renewal_cycles " +
    "WHERE subscription_id = $1 AND state = 'FAILED' AND subscription_sync_state = 'APPLIED' " +
    "AND provider_response_status IN ('failed','expired') AND attempt_number < 20 " +
    'ORDER BY updated_at DESC, cycle_id ASC LIMIT 1',
    [subscriptionId],
  )
  const cycle = retryable.rows[0]
  if (!cycle || !cycle.payment_method_id || !cycle.mandate_record_id ||
      !cycle.merchant_id || !cycle.subscriber_id || !Number.isSafeInteger(Number(cycle.attempt_number))) {
    return false
  }
  return isExactRenewalMandateActivePostgres(
    financePool, cycle.mandate_record_id, cycle.merchant_id,
    cycle.subscriber_id, cycle.payment_method_id,
  )
}

async function expireOneSubscription(
  client: W07WebhookPostgresClient,
  row: DueSubscriptionRow,
  now: string,
): Promise<{ expiredGrants: number; reconciliationRequired: boolean }> {
  if (!row.creator_id || !row.subscription_id || !row.subscriber_id) {
    return { expiredGrants: 0, reconciliationRequired: true }
  }

  const grants = await client.query<DueGrantRow & Record<string, unknown>>(
    'SELECT grant_id, subject_id, beneficiary_id, owner_type, owner_id, source_type, source_id, ' +
    'entitlement_key, resource_scope_type, resource_scope_id, status, version, ' +
    "to_char(effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS effective_at, " +
    "CASE WHEN expires_at IS NULL THEN NULL ELSE to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at " +
    "FROM membership_entitlement_grants WHERE source_type IN ('SUBSCRIPTION','FREE_TRIAL') " +
    'AND source_id = $1 ORDER BY grant_id FOR UPDATE',
    [row.subscription_id],
  )
  if (grants.rows.length === 0) {
    return { expiredGrants: 0, reconciliationRequired: true }
  }

  const naturalKeys = new Set<string>()
  for (const grant of grants.rows) {
    const naturalKey = JSON.stringify([grant.beneficiary_id, grant.entitlement_key, grant.resource_scope_type, grant.resource_scope_id])
    if (naturalKeys.has(naturalKey) || grant.subject_id !== row.subscriber_id ||
        grant.beneficiary_id !== row.subscriber_id ||
        grant.owner_type !== 'CREATOR' ||
        grant.owner_id !== row.creator_id ||
        grant.source_id !== row.subscription_id ||
        !['SUBSCRIPTION', 'FREE_TRIAL'].includes(grant.source_type) ||
        grant.resource_scope_type !== 'CREATOR' ||
        grant.resource_scope_id !== row.creator_id ||
        grant.entitlement_key !== 'creator.membership' ||
        !Number.isSafeInteger(Number(grant.version)) ||
        Number(grant.version) < 1 ||
        !grant.effective_at || !Number.isFinite(Date.parse(grant.effective_at)) ||
        Date.parse(grant.effective_at) > Date.parse(now) ||
        (!TERMINAL.has(grant.status) && (
          !grant.expires_at || !Number.isFinite(Date.parse(grant.expires_at)) ||
          Date.parse(grant.expires_at) <= Date.parse(grant.effective_at) ||
          grant.expires_at !== (grant.source_type === 'FREE_TRIAL' ? row.trial_ends_at : row.current_period_end)
        )) ||
        (!TERMINAL.has(grant.status) && !EXPIRABLE.has(grant.status))) {
      return { expiredGrants: 0, reconciliationRequired: true }
    }
    naturalKeys.add(naturalKey)
  }

  let expiredGrants = 0
  for (const grant of grants.rows) {
    if (TERMINAL.has(grant.status)) continue
    const version = Number(grant.version)
    const reason = grant.source_type === 'FREE_TRIAL'
      ? 'free trial period expired'
      : 'subscription period expired'
    const identityHash = await fingerprint([row.subscription_id, grant.grant_id])
    const correlationId = 'subscription-expiry:' + identityHash
    const idempotencyKey = 'subscription-expiry:' + identityHash
    const requestFingerprint = await fingerprint([
      grant.grant_id, version, 'EXPIRED', reason, null, correlationId,
    ])
    const updated = await client.query<{ grant_id: string; version: number } & Record<string, unknown>>(
      "UPDATE membership_entitlement_grants SET status = 'EXPIRED', revoke_reason = NULL, " +
      'version = version + 1, updated_at = $1::timestamptz ' +
      'WHERE grant_id = $2 AND source_type = $3 AND source_id = $4 AND beneficiary_id = $5 ' +
      'AND status = $6 AND version = $7 RETURNING grant_id, version',
      [now, grant.grant_id, grant.source_type, row.subscription_id, row.subscriber_id, grant.status, version],
    )
    if (updated.rows.length !== 1) throw new Error('W07_SUBSCRIPTION_EXPIRY_GRANT_CAS_FAILED')
    await client.query(
      'INSERT INTO membership_entitlement_grant_events ' +
      '(event_id, grant_id, grant_version, from_status, to_status, actor_id, reason, idempotency_key, request_fingerprint, correlation_id, created_at) ' +
      'VALUES ($1,$2,$3,$4,\'EXPIRED\',NULL,$5,$6,$7,$8,$9::timestamptz)',
      ['gev_' + crypto.randomUUID(), grant.grant_id, updated.rows[0]!.version,
        grant.status, reason, idempotencyKey, requestFingerprint, correlationId, now],
    )
    expiredGrants += 1
  }

  const changed = await client.query<{ subscription_id: string } & Record<string, unknown>>(
    "UPDATE membership_subscriptions SET status = 'EXPIRED', updated_at = $1::timestamptz, version = version + 1 " +
    'WHERE subscription_id = $2 AND subscriber_id = $3 AND status = $4 RETURNING subscription_id',
    [now, row.subscription_id, row.subscriber_id, row.status],
  )
  if (changed.rows.length !== 1) throw new Error('W07_SUBSCRIPTION_EXPIRY_SUBSCRIPTION_CAS_FAILED')

  await client.query(
    'INSERT INTO membership_subscription_lifecycle_audit ' +
    '(event_id, subscription_id, subscriber_id, operation, from_status, to_status, from_subscription_version, to_subscription_version, metadata_json, occurred_at) ' +
    "SELECT $1, subscription_id, subscriber_id, 'EXPIRE', $4, 'EXPIRED', version - 1, version, $5::jsonb, $6::timestamptz " +
    'FROM membership_subscriptions WHERE subscription_id = $2 AND subscriber_id = $3',
    ['evt_' + crypto.randomUUID(), row.subscription_id, row.subscriber_id, row.status,
      JSON.stringify({ reason: row.status === 'TRIALING' ? 'TRIAL_PERIOD_ENDED' : 'SUBSCRIPTION_PERIOD_ENDED' }), now],
  )

  return { expiredGrants, reconciliationRequired: false }
}

/**
 * Expires due subscriptions and their exact-source membership Grants.
 * Renewal outcomes are checked in the finance domain before membership writes;
 * unresolved provider outcomes are left untouched for the next W10 retry.
 */
export async function expireDueSubscriptionGrants(
  membershipPool: W07WebhookPostgresPool,
  financePool: W07WebhookPostgresPool,
  nowInput: Date = new Date(),
  limit = 25,
): Promise<SubscriptionGrantExpiryResult> {
  const now = canonicalNow(nowInput)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('W07_SUBSCRIPTION_EXPIRY_INVALID_LIMIT')
  }
  const client = await membershipPool.connect()
  let transaction = false
  try {
    await client.query('BEGIN')
    transaction = true
    const due = await client.query<DueSubscriptionRow & Record<string, unknown>>(
      "SELECT subscription_id, subscriber_id, creator_id, status, " +
      "to_char(current_period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS current_period_end, " +
      "CASE WHEN trial_ends_at IS NULL THEN NULL ELSE to_char(trial_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS trial_ends_at " +
      'FROM membership_subscriptions WHERE ' +
      "((status = 'TRIALING' AND trial_ends_at IS NOT NULL AND trial_ends_at <= $1::timestamptz) OR " +
      " (status IN ('ACTIVE','PAST_DUE','CANCELED') AND current_period_end <= $1::timestamptz AND (cancel_at IS NULL OR cancel_at <= $1::timestamptz))) " +
      'ORDER BY current_period_end ASC, subscription_id ASC LIMIT $2 FOR UPDATE SKIP LOCKED',
      [now, limit],
    )

    let expiredSubscriptions = 0
    let expiredGrants = 0
    let pendingRenewal = 0
    let reconciliationRequired = 0
    for (const row of due.rows) {
      if (await hasUnresolvedRenewal(financePool, row.subscription_id)) {
        pendingRenewal += 1
        continue
      }
      const result = await expireOneSubscription(client, row, now)
      if (result.reconciliationRequired) {
        reconciliationRequired += 1
        continue
      }
      expiredSubscriptions += 1
      expiredGrants += result.expiredGrants
    }
    await client.query('COMMIT')
    transaction = false
    return {
      scanned: due.rows.length,
      expiredSubscriptions,
      expiredGrants,
      pendingRenewal,
      reconciliationRequired,
    }
  } catch (error) {
    if (transaction) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
