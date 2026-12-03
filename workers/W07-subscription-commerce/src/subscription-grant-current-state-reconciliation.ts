import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { reconcileSubscriptionGrantEventHistory } from './grant-event-history-reconciliation.js'

type SubscriptionRow = Readonly<{
  subscription_id: string
  subscriber_id: string
  creator_id: string | null
  status: string
  current_period_start: string
  current_period_end: string
}>
type GrantRow = Readonly<{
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
  effective_at: string
  expires_at: string | null
}>
export type SubscriptionGrantCurrentStateResult = Readonly<{
  outcome: 'CONSISTENT' | 'RECONCILIATION_REQUIRED'
  sourceId: string
  subscriptionStatus: string | null
  grantCount: number
  issues: readonly Readonly<{ grantId: string; reasonCode: string }>[]
}>
const validId = (v: unknown): v is string => typeof v === 'string' &&
  v.length > 0 && v.length <= 256 && v.trim() === v &&
  !/[\u0000-\u001f\u007f]/.test(v)
const terminal = new Set(['EXPIRED', 'REVOKED', 'REFUNDED'])

/**
 * Read-only comparison of one subscription row with every Grant attached to
 * that exact SUBSCRIPTION source. It deliberately does not repair mismatches:
 * only the verified-payment rebuild primitive may recreate a missing initial
 * Grant, and terminal Grants are never revived here.
 */
export async function reconcileSubscriptionGrantCurrentState(
  pool: W07WebhookPostgresPool,
  subscriptionId: string,
): Promise<SubscriptionGrantCurrentStateResult> {
  if (!validId(subscriptionId)) {
    return { outcome: 'RECONCILIATION_REQUIRED', sourceId: subscriptionId,
      subscriptionStatus: null, grantCount: 0,
      issues: [{ grantId: '', reasonCode: 'SOURCE_ID_INVALID' }] }
  }
  const subscriptionResult = await pool.query<SubscriptionRow & Record<string, unknown>>(
    'SELECT subscription_id, subscriber_id, creator_id, status, ' +
    "to_char(current_period_start AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS current_period_start, " +
    "to_char(current_period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS current_period_end " +
    'FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 2',
    [subscriptionId],
  )
  if (subscriptionResult.rows.length !== 1) {
    return { outcome: 'RECONCILIATION_REQUIRED', sourceId: subscriptionId,
      subscriptionStatus: null, grantCount: 0,
      issues: [{ grantId: '', reasonCode: subscriptionResult.rows.length === 0
        ? 'SUBSCRIPTION_SOURCE_MISSING' : 'SUBSCRIPTION_SOURCE_DUPLICATE' }] }
  }
  const subscription = subscriptionResult.rows[0]!
  const grantsResult = await pool.query<GrantRow & Record<string, unknown>>(
    'SELECT grant_id, subject_id, beneficiary_id, owner_type, owner_id, source_type, source_id, ' +
    'entitlement_key, resource_scope_type, resource_scope_id, status, ' +
    "to_char(effective_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS effective_at, " +
    "CASE WHEN expires_at IS NULL THEN NULL ELSE to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at " +
    'FROM membership_entitlement_grants WHERE source_type = $1 AND source_id = $2 ' +
    'ORDER BY grant_id ASC LIMIT 101',
    ['SUBSCRIPTION', subscriptionId],
  )
  if (grantsResult.rows.length === 0 || grantsResult.rows.length > 100) {
    return { outcome: 'RECONCILIATION_REQUIRED', sourceId: subscriptionId,
      subscriptionStatus: subscription.status, grantCount: grantsResult.rows.length,
      issues: [{ grantId: '', reasonCode: grantsResult.rows.length === 0
        ? 'SOURCE_GRANTS_MISSING' : 'SOURCE_GRANTS_EXCEED_LIMIT' }] }
  }
  const issues: Array<{ grantId: string; reasonCode: string }> = []
  const expectedStatus = subscription.status === 'PAUSED' ? 'SUSPENDED'
    : ['ACTIVE', 'TRIALING', 'PAST_DUE'].includes(subscription.status) ? 'ACTIVE' : null
  if (!validId(subscription.subscriber_id) || !validId(subscription.creator_id) ||
      !validId(subscription.current_period_start) || !validId(subscription.current_period_end) ||
      !Number.isFinite(Date.parse(subscription.current_period_start)) ||
      !Number.isFinite(Date.parse(subscription.current_period_end)) ||
      Date.parse(subscription.current_period_end) <= Date.parse(subscription.current_period_start)) {
    issues.push({ grantId: '', reasonCode: 'SUBSCRIPTION_IDENTITY_OR_PERIOD_INVALID' })
  }
  if (subscription.status === 'PAUSING') {
    issues.push({ grantId: '', reasonCode: 'SUBSCRIPTION_LIFECYCLE_IN_PROGRESS' })
  } else if (!expectedStatus && !['CANCELED', 'EXPIRED'].includes(subscription.status)) {
    issues.push({ grantId: '', reasonCode: 'SUBSCRIPTION_STATUS_UNSUPPORTED' })
  }
  const seen = new Set<string>()
  for (const grant of grantsResult.rows) {
    let reason: string | null = null
    if (!validId(grant.grant_id) || seen.has(grant.grant_id)) reason = 'GRANT_ID_DUPLICATE_OR_INVALID'
    seen.add(grant.grant_id)
    if (!reason && (grant.source_type !== 'SUBSCRIPTION' || grant.source_id !== subscriptionId ||
      grant.subject_id !== subscription.subscriber_id || grant.beneficiary_id !== subscription.subscriber_id ||
      grant.owner_type !== 'CREATOR' || grant.owner_id !== subscription.creator_id ||
      grant.entitlement_key !== 'creator.membership' || grant.resource_scope_type !== 'CREATOR' ||
      grant.resource_scope_id !== subscription.creator_id)) {
      reason = 'GRANT_SUBSCRIPTION_IDENTITY_MISMATCH'
    }
    if (!reason && !['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED', 'REFUNDED'].includes(grant.status)) {
      reason = 'GRANT_STATUS_UNSUPPORTED'
    }
    if (!reason && expectedStatus) {
      if (!terminal.has(grant.status) && grant.status !== expectedStatus) {
        reason = 'GRANT_LIFECYCLE_STATUS_MISMATCH'
      } else if (!terminal.has(grant.status) && grant.expires_at !== subscription.current_period_end) {
        reason = 'GRANT_PERIOD_MISMATCH'
      }
    }
    if (!reason && subscription.status === 'CANCELED' &&
        !terminal.has(grant.status) && grant.status !== 'SUSPENDED') {
      reason = 'TERMINAL_SUBSCRIPTION_HAS_NONTERMINAL_GRANT'
    }
    if (!reason && subscription.status === 'EXPIRED' && !terminal.has(grant.status)) {
      reason = 'TERMINAL_SUBSCRIPTION_HAS_NONTERMINAL_GRANT'
    }
    if (reason) issues.push({ grantId: validId(grant.grant_id) ? grant.grant_id : '', reasonCode: reason })
  }
  const history = await reconcileSubscriptionGrantEventHistory(pool, subscriptionId)
  for (const issue of history.issues) {
    issues.push({ grantId: issue.grantId, reasonCode: 'EVENT_HISTORY_' + issue.reasonCode })
  }
  return {
    outcome: issues.length === 0 && history.outcome === 'CONSISTENT'
      ? 'CONSISTENT' : 'RECONCILIATION_REQUIRED',
    sourceId: subscriptionId,
    subscriptionStatus: subscription.status,
    grantCount: grantsResult.rows.length,
    issues,
  }
}
