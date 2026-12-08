import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { decideEntitlementGrantAccess } from './entitlement-grant-access-postgres.js'

const input = {
  beneficiaryId: 'user_reader',
  entitlementKey: 'creator.membership',
  resourceScopeType: 'CREATOR' as const,
  resourceScopeId: 'creator_one',
  now: '2026-12-03T12:00:00.000Z',
}
const grant = (overrides: Record<string, unknown> = {}) => ({
  grant_id: 'grant_1',
  source_type: 'SUBSCRIPTION',
  source_id: 'subscription_1',
  subject_id: 'user_reader',
  beneficiary_id: 'user_reader',
  owner_type: 'CREATOR',
  owner_id: 'creator_one',
  entitlement_key: 'creator.membership',
  resource_scope_type: 'CREATOR',
  resource_scope_id: 'creator_one',
  effective_at: '2026-12-01T00:00:00.000Z',
  expires_at: '2027-01-01T00:00:00.000Z',
  status: 'ACTIVE',
  ...overrides,
})
const poolWithRows = (rows: Record<string, unknown>[]) => ({
  query: vi.fn(async () => ({ rows, rowCount: rows.length })),
}) as unknown as W07WebhookPostgresPool

describe('W07 Grant-backed entitlement access', () => {
  it('allows an active grant only for the exact beneficiary, entitlement and creator scope', async () => {
    const pool = poolWithRows([grant()])
    await expect(decideEntitlementGrantAccess(pool, input)).resolves.toEqual({
      allowed: true, reason: 'GRANT_ACTIVE',
    })
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM membership_entitlement_grants'),
      ['user_reader', 'creator.membership', 'CREATOR', 'creator_one', 'CREATOR', 'creator_one'],
    )
  })

  it('keeps independently sourced active grants valid when another source is suspended', async () => {
    const pool = poolWithRows([
      grant({ grant_id: 'grant_suspended', status: 'SUSPENDED' }),
      grant({ grant_id: 'grant_active', source_id: 'subscription_2' }),
    ])
    await expect(decideEntitlementGrantAccess(pool, input)).resolves.toMatchObject({
      allowed: true, reason: 'GRANT_ACTIVE',
    })
  })

  it('denies grants outside their effective period and terminal or suspended states', async () => {
    const pool = poolWithRows([
      grant({ status: 'SUSPENDED', source_id: 'subscription_suspended' }),
      grant({ grant_id: 'future', source_id: 'subscription_future', effective_at: '2027-01-01T00:00:00.000Z' }),
      grant({ grant_id: 'expired', source_id: 'subscription_expired', expires_at: '2026-12-03T12:00:00.000Z' }),
      grant({ grant_id: 'revoked', source_id: 'subscription_revoked', status: 'REVOKED' }),
      grant({ grant_id: 'refunded', source_id: 'subscription_refunded', status: 'REFUNDED' }),
    ])
    await expect(decideEntitlementGrantAccess(pool, input)).resolves.toEqual({
      allowed: false, reason: 'GRANT_REQUIRED',
    })
  })

  it('fails closed when grant identity or owner scope is inconsistent', async () => {
    const pool = poolWithRows([grant({ owner_id: 'another_creator' })])
    await expect(decideEntitlementGrantAccess(pool, input)).resolves.toEqual({
      allowed: false, reason: 'RECONCILIATION_REQUIRED',
    })
  })

  it('requires unique source identity for each grant in the same scope', async () => {
    const pool = poolWithRows([
      grant({ grant_id: 'grant_1', source_id: 'subscription_same' }),
      grant({ grant_id: 'grant_2', source_id: 'subscription_same' }),
    ])
    await expect(decideEntitlementGrantAccess(pool, input)).resolves.toEqual({
      allowed: false, reason: 'RECONCILIATION_REQUIRED',
    })
  })

  it('allows a single-content purchase only for the exact content scope while retaining creator ownership', async () => {
    const pool = poolWithRows([grant({
      source_type: 'SINGLE_CONTENT_PURCHASE',
      source_id: 'order_line_123',
      entitlement_key: 'content.purchase',
      owner_id: 'creator_seller',
      resource_scope_type: 'CONTENT',
      resource_scope_id: 'content_article_123',
    })])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'content.purchase',
      resourceScopeType: 'CONTENT',
      resourceScopeId: 'content_article_123',
      resourceOwnerId: 'creator_seller',
    })).resolves.toEqual({ allowed: true, reason: 'GRANT_ACTIVE' })
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM membership_entitlement_grants'),
      ['user_reader', 'content.purchase', 'CONTENT', 'content_article_123', 'CREATOR', 'creator_seller'],
    )
  })

  it('requires a canonical creator owner for content-scope decisions', async () => {
    const pool = poolWithRows([])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'content.purchase',
      resourceScopeType: 'CONTENT',
      resourceScopeId: 'content_article_123',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('fails closed when a content grant is not owned by a creator', async () => {
    const pool = poolWithRows([grant({
      source_type: 'SINGLE_CONTENT_PURCHASE',
      source_id: 'order_line_123',
      entitlement_key: 'content.purchase',
      owner_type: 'PLATFORM',
      owner_id: 'platform',
      resource_scope_type: 'CONTENT',
      resource_scope_id: 'content_article_123',
    })])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'content.purchase',
      resourceScopeType: 'CONTENT',
      resourceScopeId: 'content_article_123',
      resourceOwnerId: 'creator_seller',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
  })


  it('allows a platform-level GROUP_SEAT only for the exact platform owner and GLOBAL scope', async () => {
    const pool = poolWithRows([grant({
      source_type: 'GROUP_SEAT',
      source_id: 'group_seat_platform_1',
      owner_type: 'PLATFORM',
      owner_id: 'luckread-platform',
      entitlement_key: 'platform.membership',
      resource_scope_type: 'GLOBAL',
      resource_scope_id: 'all-platform-content',
    })])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'platform.membership',
      resourceScopeType: 'GLOBAL',
      resourceScopeId: 'all-platform-content',
      resourceOwnerId: 'luckread-platform',
    })).resolves.toEqual({ allowed: true, reason: 'GRANT_ACTIVE' })
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining("owner_type = $5 AND owner_id = $6"),
      ['user_reader', 'platform.membership', 'GLOBAL', 'all-platform-content', 'PLATFORM', 'luckread-platform'],
    )
  })

  it('does not let a creator-owned grant satisfy platform-level GLOBAL access', async () => {
    const pool = poolWithRows([grant({
      source_type: 'GROUP_SEAT',
      owner_type: 'CREATOR',
      owner_id: 'creator_one',
      entitlement_key: 'platform.membership',
      resource_scope_type: 'GLOBAL',
      resource_scope_id: 'all-platform-content',
    })])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'platform.membership',
      resourceScopeType: 'GLOBAL',
      resourceScopeId: 'all-platform-content',
      resourceOwnerId: 'luckread-platform',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
  })

  it('does not let a non-GROUP_SEAT platform grant satisfy GLOBAL group membership access', async () => {
    const pool = poolWithRows([grant({
      source_type: 'SUBSCRIPTION',
      owner_type: 'PLATFORM',
      owner_id: 'luckread-platform',
      entitlement_key: 'platform.membership',
      resource_scope_type: 'GLOBAL',
      resource_scope_id: 'all-platform-content',
    })])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'platform.membership',
      resourceScopeType: 'GLOBAL',
      resourceScopeId: 'all-platform-content',
      resourceOwnerId: 'luckread-platform',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
  })

  it('requires the trusted platform owner for GLOBAL access', async () => {
    const pool = poolWithRows([])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input,
      entitlementKey: 'platform.membership',
      resourceScopeType: 'GLOBAL',
      resourceScopeId: 'all-platform-content',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
    expect(pool.query).not.toHaveBeenCalled()
  })

  it('does not authorize unsupported resource scopes', async () => {
    const pool = poolWithRows([grant()])
    await expect(decideEntitlementGrantAccess(pool, {
      ...input, resourceScopeType: 'COLLECTION',
    })).resolves.toEqual({ allowed: false, reason: 'RECONCILIATION_REQUIRED' })
    expect(pool.query).not.toHaveBeenCalled()
  })
})
