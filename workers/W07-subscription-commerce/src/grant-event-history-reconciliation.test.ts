import { describe, expect, it } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { reconcileSubscriptionGrantEventHistory } from './grant-event-history-reconciliation.js'

const grant = {
  grant_id: 'grant_1', subject_id: 'user_1', beneficiary_id: 'user_1',
  owner_type: 'CREATOR', owner_id: 'creator_1', source_type: 'SUBSCRIPTION',
  source_id: 'sub_1', entitlement_key: 'creator.membership',
  resource_scope_type: 'CREATOR', resource_scope_id: 'creator_1',
  status: 'ACTIVE', version: '2', expires_at: '2027-01-01T00:00:00.000Z',
}
const events = [
  { grant_id: 'grant_1', grant_version: '1', from_status: null, to_status: 'ACTIVE',
    idempotency_key: 'create_1', expires_at_before: null, expires_at_after: null },
  { grant_id: 'grant_1', grant_version: '2', from_status: 'ACTIVE', to_status: 'ACTIVE',
    idempotency_key: 'renew_1', expires_at_before: '2026-12-01T00:00:00.000Z',
    expires_at_after: '2027-01-01T00:00:00.000Z' },
]
function pool(grants: unknown[] = [grant], history: unknown[] = events) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const value = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      if (sql.includes('FROM membership_entitlement_grants')) return { rows: grants, rowCount: grants.length }
      if (sql.includes('FROM membership_entitlement_grant_events')) return { rows: history, rowCount: history.length }
      throw new Error('Unexpected query: ' + sql)
    },
  } as unknown as W07WebhookPostgresPool
  return { value, calls }
}
describe('subscription Grant event history reconciliation', () => {
  it('accepts a contiguous status and period event history without mutating data', async () => {
    const fake = pool()
    const result = await reconcileSubscriptionGrantEventHistory(fake.value, 'sub_1')
    expect(result).toEqual({
      outcome: 'CONSISTENT', sourceId: 'sub_1', grantCount: 1, checkedEventCount: 2, issues: [],
    })
    expect(fake.calls).toHaveLength(2)
    expect(fake.calls.every(call => !/^(INSERT|UPDATE|DELETE|BEGIN)/i.test(call.sql.trim()))).toBe(true)
  })
  it('requires reconciliation when a version is missing from the append-only event stream', async () => {
    const fake = pool([grant], [events[0]])
    const result = await reconcileSubscriptionGrantEventHistory(fake.value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('GRANT_EVENT_VERSION_COUNT_MISMATCH')
  })
  it('rejects broken status transitions and terminal-state resurrection in history', async () => {
    const broken = [
      events[0],
      { ...events[1], from_status: 'ACTIVE', to_status: 'REFUNDED', expires_at_before: null, expires_at_after: null },
      { ...events[1], grant_version: '3', from_status: 'REFUNDED', to_status: 'ACTIVE',
        idempotency_key: 'resurrect_1', expires_at_before: null, expires_at_after: null },
    ]
    const fake = pool([{ ...grant, version: '3', status: 'ACTIVE' }], broken)
    const result = await reconcileSubscriptionGrantEventHistory(fake.value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('GRANT_EVENT_TRANSITION_INVALID')
  })
  it('rejects a period chain that does not end at the current grant expiry', async () => {
    const broken = [{ ...events[0] }, { ...events[1], expires_at_after: '2027-02-01T00:00:00.000Z' }]
    const fake = pool([grant], broken)
    const result = await reconcileSubscriptionGrantEventHistory(fake.value, 'sub_1')
    expect(result.issues[0]?.reasonCode).toBe('GRANT_PERIOD_CURRENT_VALUE_MISMATCH')
  })
  it('fails closed for missing and excessive source Grants', async () => {
    const missing = await reconcileSubscriptionGrantEventHistory(pool([], []).value, 'sub_1')
    expect(missing.issues[0]?.reasonCode).toBe('SOURCE_GRANTS_MISSING')
    const excessive = await reconcileSubscriptionGrantEventHistory(pool(Array.from({ length: 101 }, (_, i) => ({ ...grant, grant_id: 'g_' + i })), []).value, 'sub_1')
    expect(excessive.issues[0]?.reasonCode).toBe('SOURCE_GRANTS_EXCEED_LIMIT')
  })
})
