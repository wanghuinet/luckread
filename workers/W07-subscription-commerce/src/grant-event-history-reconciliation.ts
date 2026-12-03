import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { GrantStatus } from './entitlement-grant-postgres.js'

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
  status: GrantStatus
  version: string | number
  expires_at: string | null
}>
type EventRow = Readonly<{
  grant_id: string
  grant_version: string | number
  from_status: GrantStatus | null
  to_status: GrantStatus
  idempotency_key: string
  expires_at_before: string | null
  expires_at_after: string | null
}>
export type GrantEventHistoryReconciliationResult = Readonly<{
  outcome: 'CONSISTENT' | 'RECONCILIATION_REQUIRED'
  sourceId: string
  grantCount: number
  checkedEventCount: number
  issues: readonly Readonly<{ grantId: string; reasonCode: string }>[]
}>
const statuses: readonly GrantStatus[] = ['PENDING','ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED']
const allowed: Record<GrantStatus, readonly GrantStatus[]> = {
  PENDING: ['ACTIVE','SUSPENDED','EXPIRED','REVOKED','REFUNDED'],
  ACTIVE: ['SUSPENDED','EXPIRED','REVOKED','REFUNDED'],
  SUSPENDED: ['ACTIVE','EXPIRED','REVOKED','REFUNDED'],
  EXPIRED: [], REVOKED: [], REFUNDED: [],
}
const validId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 &&
  v.length <= 256 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v)
const safeVersion = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN
  return Number.isSafeInteger(n) && n >= 1 ? n : null
}

/**
 * Read-only integrity reconciliation for every Grant belonging to one exact
 * subscription source. It validates append-only event continuity and period
 * revision continuity; it never mutates or repairs grant rows.
 */
export async function reconcileSubscriptionGrantEventHistory(
  pool: W07WebhookPostgresPool,
  subscriptionId: string,
): Promise<GrantEventHistoryReconciliationResult> {
  if (!validId(subscriptionId)) {
    return { outcome: 'RECONCILIATION_REQUIRED', sourceId: subscriptionId, grantCount: 0,
      checkedEventCount: 0, issues: [{ grantId: '', reasonCode: 'SOURCE_ID_INVALID' }] }
  }
  const grantsResult = await pool.query<GrantRow & Record<string, unknown>>(
    'SELECT grant_id, subject_id, beneficiary_id, owner_type, owner_id, source_type, source_id, ' +
    'entitlement_key, resource_scope_type, resource_scope_id, status, version::text AS version, ' +
    "CASE WHEN expires_at IS NULL THEN NULL ELSE to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at " +
    'FROM membership_entitlement_grants WHERE source_type = $1 AND source_id = $2 ' +
    'ORDER BY grant_id ASC LIMIT 101',
    ['SUBSCRIPTION', subscriptionId],
  )
  if (grantsResult.rows.length === 0 || grantsResult.rows.length > 100) {
    return { outcome: 'RECONCILIATION_REQUIRED', sourceId: subscriptionId, grantCount: 0,
      checkedEventCount: 0, issues: [{ grantId: '', reasonCode: grantsResult.rows.length === 0
        ? 'SOURCE_GRANTS_MISSING' : 'SOURCE_GRANTS_EXCEED_LIMIT' }] }
  }
  const grantIds = grantsResult.rows.map(g => g.grant_id)
  const eventsResult = await pool.query<EventRow & Record<string, unknown>>(
    'SELECT grant_id, grant_version::text AS grant_version, from_status, to_status, idempotency_key, ' +
    "CASE WHEN expires_at_before IS NULL THEN NULL ELSE to_char(expires_at_before AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at_before, " +
    "CASE WHEN expires_at_after IS NULL THEN NULL ELSE to_char(expires_at_after AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') END AS expires_at_after " +
    'FROM membership_entitlement_grant_events WHERE grant_id = ANY($1::text[]) ' +
    'ORDER BY grant_id ASC, grant_version ASC',
    [grantIds],
  )
  const eventsByGrant = new Map<string, EventRow[]>()
  for (const event of eventsResult.rows) {
    const list = eventsByGrant.get(event.grant_id) ?? []
    list.push(event)
    eventsByGrant.set(event.grant_id, list)
  }
  const issues: Array<{ grantId: string; reasonCode: string }> = []
  const seenGrantIds = new Set<string>()
  const seenScopes = new Set<string>()
  for (const grant of grantsResult.rows) {
    let reason: string | null = null
    const version = safeVersion(grant.version)
    const naturalKey = [grant.beneficiary_id, grant.entitlement_key, grant.resource_scope_type, grant.resource_scope_id].join('\u0000')
    if (!validId(grant.grant_id) || seenGrantIds.has(grant.grant_id)) reason = 'GRANT_ID_DUPLICATE_OR_INVALID'
    seenGrantIds.add(grant.grant_id)
    if (!reason && (!validId(grant.subject_id) || !validId(grant.beneficiary_id) ||
      !validId(grant.owner_id) || grant.owner_type !== 'CREATOR' ||
      grant.source_type !== 'SUBSCRIPTION' || grant.source_id !== subscriptionId ||
      !validId(grant.entitlement_key) || !validId(grant.resource_scope_type) ||
      !validId(grant.resource_scope_id) || !statuses.includes(grant.status) || version === null)) {
      reason = 'GRANT_SOURCE_IDENTITY_INVALID'
    }
    if (!reason && seenScopes.has(naturalKey)) reason = 'GRANT_SCOPE_DUPLICATE'
    seenScopes.add(naturalKey)
    const events = eventsByGrant.get(grant.grant_id) ?? []
    if (!reason && (version === null || events.length !== version)) reason = 'GRANT_EVENT_VERSION_COUNT_MISMATCH'
    let previousStatus: GrantStatus | null = null
    let previousExpiry: string | null | undefined
    const idempotencyKeys = new Set<string>()
    for (let i = 0; !reason && i < events.length; i++) {
      const event = events[i]
      const eventVersion = safeVersion(event.grant_version)
      if (event.grant_id !== grant.grant_id || eventVersion !== i + 1 ||
        !validId(event.idempotency_key) || idempotencyKeys.has(event.idempotency_key) ||
        !statuses.includes(event.to_status) ||
        (i === 0 ? event.from_status !== null : event.from_status !== previousStatus)) {
        reason = 'GRANT_EVENT_SEQUENCE_INVALID'
        break
      }
      const hasBefore = event.expires_at_before !== null
      const hasAfter = event.expires_at_after !== null
      if (hasBefore !== hasAfter) {
        reason = 'GRANT_PERIOD_EVENT_INCOMPLETE'
        break
      }
      if (i > 0 && (!previousStatus ||
        (previousStatus === event.to_status
          ? !(hasBefore && hasAfter && event.expires_at_before !== event.expires_at_after)
          : !allowed[previousStatus].includes(event.to_status)))) {
        reason = 'GRANT_EVENT_TRANSITION_INVALID'
        break
      }
      if (hasBefore && hasAfter) {
        if (previousExpiry !== undefined && event.expires_at_before !== previousExpiry) {
          reason = 'GRANT_PERIOD_EVENT_CHAIN_INVALID'
          break
        }
        previousExpiry = event.expires_at_after
      }
      previousStatus = event.to_status
      idempotencyKeys.add(event.idempotency_key)
    }
    if (!reason && previousStatus !== grant.status) reason = 'GRANT_EVENT_CURRENT_STATUS_MISMATCH'
    if (!reason && previousExpiry !== undefined && previousExpiry !== grant.expires_at) {
      reason = 'GRANT_PERIOD_CURRENT_VALUE_MISMATCH'
    }
    if (reason) issues.push({ grantId: validId(grant.grant_id) ? grant.grant_id : '', reasonCode: reason })
  }
  return {
    outcome: issues.length ? 'RECONCILIATION_REQUIRED' : 'CONSISTENT',
    sourceId: subscriptionId,
    grantCount: grantsResult.rows.length,
    checkedEventCount: eventsResult.rows.length,
    issues,
  }
}
