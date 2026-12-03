import { describe, expect, it } from 'vitest'
import { expireDueSubscriptionGrants } from './subscription-grant-expiry-postgres.js'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const NOW = '2026-12-04T12:00:00.000Z'

type Grant = {
  grant_id: string; subject_id: string; beneficiary_id: string; owner_type: string; owner_id: string
  source_type: string; source_id: string; entitlement_key: string; resource_scope_type: string
  resource_scope_id: string; status: string; version: number
  effective_at: string; expires_at: string | null
}

class MemoryMembershipPool implements W07WebhookPostgresPool {
  readonly statements: Array<{ sql: string; values: unknown[] }> = []
  readonly grantEvents: unknown[][] = []
  readonly auditEvents: unknown[][] = []
  subscriptionStatus = 'ACTIVE'
  constructor(readonly dueRows: Array<Record<string, unknown>>, readonly grants: Grant[]) {}

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<{ rows: Row[]; rowCount: number | null }> {
    void sql; void values
    throw new Error('Membership transaction client expected')
  }

  async connect(): Promise<W07WebhookPostgresClient> {
    return {
      query: async <Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) => {
        this.statements.push({ sql, values })
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 }
        if (sql.includes('FROM membership_subscriptions WHERE') && sql.includes('FOR UPDATE SKIP LOCKED')) {
          return { rows: structuredClone(this.dueRows) as unknown as Row[], rowCount: this.dueRows.length }
        }
        if (sql.includes('FROM membership_entitlement_grants WHERE source_type IN')) {
          const rows = this.grants.filter((grant) => grant.source_id === values[0])
          return { rows: structuredClone(rows) as unknown as Row[], rowCount: rows.length }
        }
        if (sql.startsWith('UPDATE membership_entitlement_grants SET status')) {
          const [now, grantId, sourceType, sourceId, beneficiaryId, status, version] = values
          const grant = this.grants.find((item) => item.grant_id === grantId && item.source_type === sourceType &&
            item.source_id === sourceId && item.beneficiary_id === beneficiaryId && item.status === status && item.version === version)
          if (!grant) return { rows: [], rowCount: 0 }
          grant.status = 'EXPIRED'; grant.version += 1
          return { rows: [{ grant_id: grant.grant_id, version: grant.version }] as unknown as Row[], rowCount: 1 }
        }
        if (sql.startsWith('INSERT INTO membership_entitlement_grant_events')) {
          this.grantEvents.push(values)
          return { rows: [], rowCount: 1 }
        }
        if (sql.startsWith('UPDATE membership_subscriptions SET status')) {
          const [now, subscriptionId, subscriberId, expectedStatus] = values
          if (subscriptionId !== 'sub_1' || subscriberId !== 'user_1' || expectedStatus !== this.subscriptionStatus) {
            return { rows: [], rowCount: 0 }
          }
          this.subscriptionStatus = 'EXPIRED'
          return { rows: [{ subscription_id: subscriptionId }] as unknown as Row[], rowCount: 1 }
        }
        if (sql.startsWith('INSERT INTO membership_subscription_lifecycle_audit')) {
          this.auditEvents.push(values)
          return { rows: [], rowCount: 1 }
        }
        throw new Error('Unhandled membership SQL: ' + sql)
      },
      release: () => undefined,
    }
  }
}

class MemoryFinancePool implements W07WebhookPostgresPool {
  constructor(
    private readonly unresolved: boolean,
    private readonly retryableFailure = false,
    private readonly activeMandate = false,
  ) {}
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<{ rows: Row[]; rowCount: number | null }> {
    void values
    let rows: Array<Record<string, unknown>> = []
    if (sql.includes('SELECT cycle_id FROM subscription_renewal_cycles')) {
      rows = this.unresolved ? [{ cycle_id: 'cycle_1' }] : []
    } else if (sql.includes('SELECT merchant_id, subscriber_id')) {
      rows = this.retryableFailure ? [{
        merchant_id: 'merchant_1', subscriber_id: 'user_1',
        payment_method_id: 'pm_1', mandate_record_id: 'mandate_1', attempt_number: 2,
      }] : []
    } else if (sql.includes('SELECT 1 AS active FROM payment_mandates')) {
      rows = this.activeMandate ? [{ active: 1 }] : []
    }
    return { rows: rows as Row[], rowCount: rows.length }
  }
  async connect(): Promise<W07WebhookPostgresClient> { throw new Error('Finance read does not open a transaction') }
}

const due = (status = 'ACTIVE') => ({
  subscription_id: 'sub_1', subscriber_id: 'user_1', creator_id: 'creator_1', status,
  current_period_end: '2026-12-01T00:00:00.000Z', trial_ends_at: status === 'TRIALING' ? '2026-12-01T00:00:00.000Z' : null,
})
const grant = (sourceType = 'SUBSCRIPTION', status = 'ACTIVE'): Grant => ({
  grant_id: 'grant_1', subject_id: 'user_1', beneficiary_id: 'user_1', owner_type: 'CREATOR',
  owner_id: 'creator_1', source_type: sourceType, source_id: 'sub_1',
  entitlement_key: 'creator.membership', resource_scope_type: 'CREATOR', resource_scope_id: 'creator_1',
  status, version: 2, effective_at: '2026-11-01T00:00:00.000Z',
  expires_at: '2026-12-01T00:00:00.000Z',
})

describe('W07 subscription and trial Grant expiry', () => {
  it('expires the exact subscription Grant and appends Grant plus subscription audit events', async () => {
    const membership = new MemoryMembershipPool([due()], [grant()])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result).toEqual({
      scanned: 1, expiredSubscriptions: 1, expiredGrants: 1, pendingRenewal: 0, reconciliationRequired: 0,
    })
    expect(membership.grants[0]).toMatchObject({ status: 'EXPIRED', version: 3 })
    expect(membership.grantEvents).toHaveLength(1)
    expect(membership.grantEvents[0]?.[4]).toBe('subscription period expired')
    expect(membership.auditEvents).toHaveLength(1)
    expect(membership.subscriptionStatus).toBe('EXPIRED')
  })

  it('expires a free-trial Grant only after its trial end', async () => {
    const membership = new MemoryMembershipPool([due('TRIALING')], [grant('FREE_TRIAL')])
    membership.subscriptionStatus = 'TRIALING'
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result.expiredSubscriptions).toBe(1)
    expect(membership.grants[0]?.status).toBe('EXPIRED')
    expect(membership.grantEvents[0]?.[4]).toBe('free trial period expired')
  })

  it('leaves a due subscription unchanged when its exact source Grant is missing', async () => {
    const membership = new MemoryMembershipPool([due()], [])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result.reconciliationRequired).toBe(1)
    expect(result.expiredSubscriptions).toBe(0)
    expect(membership.subscriptionStatus).toBe('ACTIVE')
    expect(membership.auditEvents).toHaveLength(0)
  })

  it('fails closed when a source Grant belongs to a different beneficiary', async () => {
    const mismatched = grant()
    mismatched.subject_id = 'user_other'
    mismatched.beneficiary_id = 'user_other'
    const membership = new MemoryMembershipPool([due()], [mismatched])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result.reconciliationRequired).toBe(1)
    expect(result.expiredSubscriptions).toBe(0)
    expect(membership.grants[0]?.status).toBe('ACTIVE')
    expect(membership.auditEvents).toHaveLength(0)
  })

  it('fails closed when a source has duplicate entitlement and resource-scope keys', async () => {
    const duplicate = { ...grant(), grant_id: 'grant_2', version: 1 }
    const membership = new MemoryMembershipPool([due()], [grant(), duplicate])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result.reconciliationRequired).toBe(1)
    expect(result.expiredSubscriptions).toBe(0)
    expect(membership.grants.every((item) => item.status === 'ACTIVE')).toBe(true)
  })

  it('keeps a confirmed failed renewal pending while its exact mandate remains retryable', async () => {
    const membership = new MemoryMembershipPool([due()], [grant()])
    const result = await expireDueSubscriptionGrants(
      membership, new MemoryFinancePool(false, true, true), new Date(NOW),
    )

    expect(result.pendingRenewal).toBe(1)
    expect(result.expiredSubscriptions).toBe(0)
    expect(membership.grants[0]?.status).toBe('ACTIVE')
  })
  it('does not expire while a provider renewal outcome is unresolved', async () => {
    const membership = new MemoryMembershipPool([due()], [grant()])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(true), new Date(NOW))

    expect(result.pendingRenewal).toBe(1)
    expect(result.expiredSubscriptions).toBe(0)
    expect(membership.grants[0]?.status).toBe('ACTIVE')
    expect(membership.subscriptionStatus).toBe('ACTIVE')
  })

  it('preserves refunded or revoked source Grants and never revives terminal history', async () => {
    const terminal = grant('SUBSCRIPTION', 'REFUNDED')
    terminal.expires_at = '2026-11-15T00:00:00.000Z'
    const membership = new MemoryMembershipPool([due()], [terminal])
    const result = await expireDueSubscriptionGrants(membership, new MemoryFinancePool(false), new Date(NOW))

    expect(result.expiredSubscriptions).toBe(1)
    expect(result.expiredGrants).toBe(0)
    expect(membership.grants[0]).toMatchObject({ status: 'REFUNDED', version: 2 })
  })
})
