import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  resolveRenewalAdmissionSnapshot,
  type RenewalAdmissionVerifiers,
} from './renewal-jurisdiction-admission-postgres.js'

const now = '2026-12-02T00:00:00.000Z'
const snapshot = {
  creatorId: 'creator_01',
  merchantId: 'merchant_01',
  marketCode: 'US-CA',
  sellerEstablishmentCountry: 'US',
  sellerTaxResidenceCountry: 'US',
  admissionId: 'mma_original',
  buyerMarketDeclaration: {
    marketCode: 'SG',
    evidenceType: 'BUYER_DECLARATION',
    evidenceStatus: 'DECLARED_UNVERIFIED',
    resolvedAt: now,
  },
}
const orderRow = {
  customer_id: 'subscriber_01',
  order_status: 'COMPLETED',
  payment_status: 'succeeded',
  order_line_id: 'line_original',
  item_type: 'MEMBERSHIP_PLAN',
  item_ref: 'plan_01',
  item_version: '1',
  item_snapshot_json: JSON.stringify({ planId: 'plan_01', planVersion: 1, creatorId: 'creator_01', luckreadMarketAdmission: snapshot }),
}
const sellerRow = {
  admission_id: 'mma_current',
  merchant_id: 'merchant_01',
  market_code: 'US-CA',
  seller_establishment_country: 'US',
  seller_tax_residence_country: 'US',
  admission_version: '4',
  association_version: '3',
  declaration_version: '2',
  review_decision_ref: 'w06:decision:seller:1',
  legal_policy_ref: 'seller-policy-v4',
  seller_qualification_ref: 'qual_01',
}
const providerRefs = [
  { sourceType: 'PROVIDER_CAPABILITY', capabilityType: 'TAX_CALCULATION', jurisdiction: 'SG', providerId: 'taxjar', providerReference: 'tax-sg-v2', evidenceRef: 'pcrd_tax_123456789012' },
  { sourceType: 'PROVIDER_CAPABILITY', capabilityType: 'PAYMENT_PROCESSING', jurisdiction: 'SG', providerId: 'hyperswitch', providerReference: 'psp-sg-v3', evidenceRef: 'pcrd_psp_123456789012' },
]
const policyRow = {
  policy_id: 'policy_sg_subscription',
  policy_version: '7',
  policy_hash: 'a'.repeat(64),
  product_type: 'SUBSCRIPTION',
  transaction_type: 'RENEWAL',
  product_seller_role: 'CREATOR',
  tax_collection_role: 'CREATOR_COLLECTS',
  tax_calculation_provider_ref: 'tax-sg-v2',
  psp_route_policy_ref: 'psp-sg-v3',
  source_references: JSON.stringify(providerRefs),
  policy_decision_id: 'jprd_policy_123456789012',
  admitted_at: now,
}

function database(overrides: { order?: Record<string, unknown>[]; seller?: Record<string, unknown>[]; policy?: Record<string, unknown>[] } = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const db: W07WebhookPostgresPool = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      const rows = sql.includes('FROM orders o') ? (overrides.order ?? [orderRow])
        : sql.includes('FROM merchant_market_admissions') ? (overrides.seller ?? [sellerRow])
          : (overrides.policy ?? [policyRow])
      return { rows: rows as Row[], rowCount: rows.length }
    },
    async connect() { throw new Error('read-only admission resolver must not open transactions') },
  }
  return { db, calls }
}
function verifiers(overrides: Partial<RenewalAdmissionVerifiers> = {}) {
  return {
    verifySellerReview: vi.fn(async () => true),
    verifyPolicyDecision: vi.fn(async () => true),
    verifyProviderCapability: vi.fn(async () => true),
    ...overrides,
  }
}
const input = {
  subscriptionId: 'sub_01',
  subscriberId: 'subscriber_01',
  creatorId: 'creator_01',
  entitlementSnapshotRef: 'commerce-order:ord_original:line:line_original',
  now,
}

describe('W07 independent renewal jurisdiction admission', () => {
  it('traces the immutable buyer declaration and independently admits the RENEWAL policy', async () => {
    const f = database()
    const verify = verifiers()
    const result = await resolveRenewalAdmissionSnapshot(f.db, input, verify)

    expect(result.transactionType).toBe('RENEWAL')
    expect(result.creatorMarket.marketCode).toBe('US')
    expect(result.creatorMarket.sellerAdmissionMarketCode).toBe('US-CA')
    expect(result.buyerMarket.marketCode).toBe('SG')
    expect(result.buyerMarket.originalOrderId).toBe('ord_original')
    expect(result.buyerMarket.originalOrderLineId).toBe('line_original')
    expect(result.policy).toMatchObject({
      transactionType: 'RENEWAL',
      productType: 'SUBSCRIPTION',
      policyId: 'policy_sg_subscription',
      policyVersion: 7,
      policyDecisionId: 'jprd_policy_123456789012',
    })
    expect(f.calls[0]?.values).toEqual(['ord_original', 'line_original'])
    expect(f.calls[0]?.sql).toContain("p.status='succeeded'")
    expect(f.calls[0]?.sql).toContain('o.confirmed_at IS NOT NULL')
    expect(f.calls[1]?.values).toEqual(['creator_01', 'US-CA', now])
    expect(f.calls[2]?.values).toEqual(['SG', now])
    expect(f.calls[2]?.sql).toContain("p.transaction_type='RENEWAL'")
    expect(verify.verifyPolicyDecision).toHaveBeenCalledWith(expect.objectContaining({
      marketCode: 'SG', productType: 'SUBSCRIPTION', transactionType: 'RENEWAL',
    }))
    expect(verify.verifyProviderCapability).toHaveBeenCalledTimes(2)
  })

  it('fails closed when the original order-line evidence is missing or belongs to another subscriber', async () => {
    const missing = database({ order: [] })
    await expect(resolveRenewalAdmissionSnapshot(missing.db, input, verifiers()))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
    const wrongOwner = database({ order: [{ ...orderRow, customer_id: 'attacker' }] })
    await expect(resolveRenewalAdmissionSnapshot(wrongOwner.db, input, verifiers()))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
  })

  it('does not reuse an INITIAL policy receipt for a renewal', async () => {
    const f = database({ policy: [{ ...policyRow, transaction_type: 'INITIAL' }] })
    await expect(resolveRenewalAdmissionSnapshot(f.db, input, verifiers()))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
  })

  it('fails closed when seller qualification review or a provider capability is revoked', async () => {
    const sellerRevoked = verifiers({ verifySellerReview: async () => false })
    const f1 = database()
    await expect(resolveRenewalAdmissionSnapshot(f1.db, input, sellerRevoked))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
    const sellerMarketChanged = database({ seller: [{ ...sellerRow, seller_establishment_country: 'CA' }] })
    await expect(resolveRenewalAdmissionSnapshot(sellerMarketChanged.db, input, verifiers()))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
    const providerRevoked = verifiers({ verifyProviderCapability: async () => false })
    const f2 = database()
    await expect(resolveRenewalAdmissionSnapshot(f2.db, input, providerRevoked))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
  })

  it('fails closed when the policy approval is unavailable or the renewal policy is absent', async () => {
    const noPolicy = database({ policy: [] })
    await expect(resolveRenewalAdmissionSnapshot(noPolicy.db, input, verifiers()))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_INVALID')
    const unavailable = verifiers({ verifyPolicyDecision: async () => { throw new Error('W06 unavailable') } })
    const f = database()
    await expect(resolveRenewalAdmissionSnapshot(f.db, input, unavailable))
      .rejects.toThrow('W07_RENEWAL_ADMISSION_UNAVAILABLE')
  })
})
