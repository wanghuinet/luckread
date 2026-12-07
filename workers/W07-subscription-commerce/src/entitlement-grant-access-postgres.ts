import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type EntitlementGrantAccessInput = Readonly<{
  beneficiaryId: string
  entitlementKey: string
  resourceScopeType: 'CREATOR' | 'CONTENT' | 'COLLECTION' | 'GLOBAL'
  resourceScopeId: string
  /** Canonical owner supplied by the trusted access caller. Required for CONTENT creator ownership and GLOBAL platform ownership. */
  resourceOwnerId?: string
  now: string
}>

export type EntitlementGrantAccessDecision = Readonly<{
  allowed: boolean
  reason: 'GRANT_ACTIVE' | 'GRANT_REQUIRED' | 'RECONCILIATION_REQUIRED'
}>

type GrantAccessRow = Record<string, unknown> & {
  grant_id: string
  source_type: string
  source_id: string
  subject_id: string
  beneficiary_id: string
  owner_type: string
  owner_id: string
  entitlement_key: string
  resource_scope_type: string
  resource_scope_id: string
  effective_at: string
  expires_at: string | null
  status: string
}

const statuses = new Set(['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED', 'REFUNDED'])
const sourceTypes = new Set(['SUBSCRIPTION', 'LIFETIME_PURCHASE', 'SINGLE_CONTENT_PURCHASE', 'COLLECTION_PURCHASE', 'GIFT_REDEMPTION', 'GROUP_SEAT', 'FREE_TRIAL', 'ADMIN_COMPLIMENTARY'])
const validDate = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))

/**
 * W07 exposes only grant-derived facts. W03 remains the final content authority.
 * Creator-wide grants must match the exact creator owner and scope. A content
 * grant is scoped to the exact content ID; its creator owner is retained as a
 * separate seller/ownership fact and is validated by W03 against the canonical
 * content record before W03 grants access. Unsupported scope ownership fails closed.
 */
export async function decideEntitlementGrantAccess(
  pool: W07WebhookPostgresPool,
  input: EntitlementGrantAccessInput,
): Promise<EntitlementGrantAccessDecision> {
  const isCreatorScope = input.resourceScopeType === 'CREATOR'
  const isContentScope = input.resourceScopeType === 'CONTENT'
  const isPlatformScope = input.resourceScopeType === 'GLOBAL'
  if (!input.beneficiaryId || !input.entitlementKey || !input.resourceScopeId ||
      !validDate(input.now) ||
      (!isCreatorScope && !isContentScope && !isPlatformScope) ||
      ((isContentScope || isPlatformScope) &&
        (!input.resourceOwnerId || input.resourceOwnerId.length === 0 || input.resourceOwnerId.length > 256)) ||
      (isCreatorScope && input.resourceOwnerId !== undefined)) {
    return { allowed: false, reason: 'RECONCILIATION_REQUIRED' }
  }

  const expectedOwnerType = isPlatformScope ? 'PLATFORM' : 'CREATOR'
  const expectedOwnerId = isCreatorScope ? input.resourceScopeId : input.resourceOwnerId!
  const result = await pool.query<GrantAccessRow>(
    'SELECT grant_id, source_type, source_id, subject_id, beneficiary_id, owner_type, owner_id, entitlement_key, ' +
    'resource_scope_type, resource_scope_id, effective_at::text AS effective_at, ' +
    'expires_at::text AS expires_at, status ' +
    'FROM membership_entitlement_grants ' +
    'WHERE beneficiary_id = $1 AND entitlement_key = $2 AND resource_scope_type = $3 ' +
    'AND resource_scope_id = $4 AND owner_type = $5 AND owner_id = $6 ORDER BY grant_id LIMIT 101',
    [input.beneficiaryId, input.entitlementKey, input.resourceScopeType, input.resourceScopeId, expectedOwnerType, expectedOwnerId],
  )

  if (result.rows.length > 100) return { allowed: false, reason: 'RECONCILIATION_REQUIRED' }
  const now = Date.parse(input.now)
  let active = false
  const sourceKeys = new Set<string>()
  for (const row of result.rows) {
    const sourceKey = row.source_type + ':' + row.source_id
    if (typeof row.grant_id !== 'string' || !row.grant_id || !sourceTypes.has(row.source_type) ||
        typeof row.source_id !== 'string' || !row.source_id || sourceKeys.has(sourceKey) || row.subject_id !== input.beneficiaryId ||
        row.beneficiary_id !== input.beneficiaryId || row.owner_type !== expectedOwnerType ||
        row.owner_id !== expectedOwnerId ||
        (isPlatformScope && row.source_type !== 'GROUP_SEAT') ||
        row.entitlement_key !== input.entitlementKey ||
        row.resource_scope_type !== input.resourceScopeType ||
        row.resource_scope_id !== input.resourceScopeId || !statuses.has(row.status) ||
        !validDate(row.effective_at) ||
        (row.expires_at !== null && !validDate(row.expires_at))) {
      return { allowed: false, reason: 'RECONCILIATION_REQUIRED' }
    }
    sourceKeys.add(sourceKey)
    if (row.status === 'ACTIVE' && Date.parse(row.effective_at) <= now &&
        (row.expires_at === null || Date.parse(row.expires_at) > now)) {
      active = true
    }
  }
  return active
    ? { allowed: true, reason: 'GRANT_ACTIVE' }
    : { allowed: false, reason: 'GRANT_REQUIRED' }
}
