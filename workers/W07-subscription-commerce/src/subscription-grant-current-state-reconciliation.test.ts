import { describe, expect, it } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { reconcileSubscriptionGrantCurrentState } from './subscription-grant-current-state-reconciliation.js'

const subscription = {
  subscription_id: 'sub_1', subscriber_id: 'user_1', creator_id: 'creator_1',
  status: 'ACTIVE', current_period_start: '2026-12-01T00:00:00.000Z',
  current_period_end: '2027-01-01T00:00:00.000Z',
}
const grant = {
  grant_id: 'grant_1', subject_id: 'user_1', beneficiary_id: 'user_1',
  owner_type: 'CREATOR', owner_id: 'creator_1', source_type: 'SUBSCRIPTION',
  source_id: 'sub_1', entitlement_key: 'creator.membership',
  resource_scope_type: 'CREATOR', resource_scope_id: 'creator_1',
  status: 'ACTIVE', version: '1', effective_at: '2026-12-01T00:00:00.000Z',
  expires_at: '2027-01-01T00:00:00.000Z',
}
const events = [{
  grant_id: 'grant_1', grant_version: '1', from_status: null, to_status: 'ACTIVE',
  idempotency_key: 'create_1', expires_at_before: null, expires_at_after: null,
}]
function pool(sub: typeof subscription | null = subscription, grants: unknown[] = [grant], history: unknown[] = events) {
  const calls: string[] = []
  const value = {
    async query(sql: string) {
      calls.push(sql)
      if (sql.includes('FROM membership_subscriptions')) return { rows: sub ? [sub] : [], rowCount: sub ? 1 : 0 }
      if (sql.includes('FROM membership_entitlement_grants')) return { rows: grants, rowCount: grants.length }
      if (sql.includes('FROM membership_entitlement_grant_events')) return { rows: history, rowCount: history.length }
      throw new Error('Unexpected query: ' + sql)
    },
  } as unknown as W07WebhookPostgresPool
  return { value, calls }
}
describe('subscription Grant current-state reconciliation', () => {
  it('accepts matching active subscription and Grant state without writes', async () => {
    const fake = pool()
    const result = await reconcileSubscriptionGrantCurrentState(fake.value, 'sub_1')
    expect(result.outcome).toBe('CONSISTENT')
    expect(result.issues).toEqual([])
    expect(fake.calls).toHaveLength(4)
    expect(fake.calls.every(sql => !/^(INSERT|UPDATE|DELETE|BEGIN)/i.test(sql.trim()))).toBe(true)
  })
  it('requires reconciliation for a paused subscription with an active Grant', async () => {
    const result = await reconcileSubscriptionGrantCurrentState(
      pool({ ...subscription, status: 'PAUSED' }).value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('GRANT_LIFECYCLE_STATUS_MISMATCH')
  })
  it('requires reconciliation for a mismatched creator scope or period', async () => {
    const result = await reconcileSubscriptionGrantCurrentState(
      pool(subscription, [{ ...grant, resource_scope_id: 'creator_other' }]).value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('GRANT_SUBSCRIPTION_IDENTITY_MISMATCH')
    const period = await reconcileSubscriptionGrantCurrentState(
      pool(subscription, [{ ...grant, expires_at: '2027-02-01T00:00:00.000Z' }]).value, 'sub_1')
    expect(period.issues[0]?.reasonCode).toBe('GRANT_PERIOD_MISMATCH')
  })
  it('never treats a canceled or expired subscription as an active entitlement', async () => {
    const result = await reconcileSubscriptionGrantCurrentState(
      pool({ ...subscription, status: 'CANCELED' }).value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('TERMINAL_SUBSCRIPTION_HAS_NONTERMINAL_GRANT')
  })
  it('fails closed for missing subscription or source Grants', async () => {
    const missingSubscription = await reconcileSubscriptionGrantCurrentState(pool(null).value, 'sub_1')
    expect(missingSubscription.issues[0]?.reasonCode).toBe('SUBSCRIPTION_SOURCE_MISSING')
    const missingGrant = await reconcileSubscriptionGrantCurrentState(pool(subscription, [], []).value, 'sub_1')
    expect(missingGrant.issues[0]?.reasonCode).toBe('SOURCE_GRANTS_MISSING')
  })
})
