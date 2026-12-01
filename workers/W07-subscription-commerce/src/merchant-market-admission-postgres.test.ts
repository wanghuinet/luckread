import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import { resolveActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js'

const row = {
  admission_id: 'mma_01',
  creator_id: 'creator_01',
  merchant_id: 'mrc_' + 'A'.repeat(26),
  market_code: 'US-CA',
  admission_version: 3,
  association_version: 2,
  declaration_version: 1,
  product_seller_role: 'CREATOR',
  tax_collection_role: 'PLATFORM_DEEMED_SUPPLIER',
  tax_policy_version: 4,
  tax_decision_ref: 'tax-decision:us-ca:v4',
  tax_calculation_provider_ref: 'tax-provider:approved:v2',
  psp_route_ref: 'psp-route:us-ca',
  psp_route_policy_ref: 'psp-policy:us-ca:v3',
  legal_policy_ref: 'jurisdiction:us-ca:subscription:v4',
  review_decision_ref: 'w06:decision:approved:123',
  seller_establishment_country: 'US',
  seller_legal_form: 'LLC',
  seller_tax_residence_country: 'US',
}

function poolWith(rows: Array<Record<string, unknown>> = [row], failure?: Error) {
  const query = vi.fn(async (_sql: string, _values: unknown[] = []) => {
    if (failure) throw failure
    return { rows, rowCount: rows.length }
  })
  return { db: { query, connect: vi.fn() } as unknown as W07WebhookPostgresPool, query }
}

describe('W07 active Creator market admission resolver', () => {
  it('returns a server-owned active admission with separate product seller and tax collection roles', async () => {
    const f = poolWith()
    const result = await resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'US-CA', async () => true)
    expect(result).toEqual({
      creatorId: 'creator_01',
      merchantId: 'mrc_' + 'A'.repeat(26),
      marketCode: 'US-CA',
      admissionId: 'mma_01',
      admissionVersion: 3,
      associationVersion: 2,
      declarationVersion: 1,
      productSellerRole: 'CREATOR',
      taxCollectionRole: 'PLATFORM_DEEMED_SUPPLIER',
      taxPolicyVersion: 4,
      taxDecisionRef: 'tax-decision:us-ca:v4',
      taxCalculationProviderRef: 'tax-provider:approved:v2',
      pspRouteRef: 'psp-route:us-ca',
      pspRoutePolicyRef: 'psp-policy:us-ca:v3',
      legalPolicyRef: 'jurisdiction:us-ca:subscription:v4',
      reviewDecisionRef: 'w06:decision:approved:123',
      sellerEstablishmentCountry: 'US',
      sellerLegalForm: 'LLC',
      sellerTaxResidenceCountry: 'US',
    })
    expect(f.query).toHaveBeenCalledTimes(1)
    const [sql, values] = f.query.mock.calls[0]!
    expect(values).toEqual(['creator_01', 'US-CA'])
    expect(sql).toContain('ORDER BY creator_id, market_code, declaration_version DESC, version DESC')
    expect(sql).toContain("c.status = 'ACTIVE'")
    expect(sql).toContain("q.capability = 'SUBSCRIPTION'")
    expect(sql).toContain("p.transaction_type = 'INITIAL'")
    expect(sql).toContain("p.tax_collection_role IN")
    expect(sql).toContain('p.policy_version::text = a.tax_policy_version')
    expect(sql).toContain('p.psp_route_policy_ref = a.psp_route_ref')
  })

  it('fails closed when W06 cannot confirm the exact approved decision snapshot', async () => {
    const f=poolWith()
    await expect(resolveActiveCreatorMarketAdmission(f.db,'creator_01','US-CA',async()=>false))
      .rejects.toMatchObject({code:'RESOURCE_NOT_FOUND',status:404})
  })

  it('fails closed when the W06 decision verifier is unavailable', async () => {
    const f=poolWith()
    await expect(resolveActiveCreatorMarketAdmission(f.db,'creator_01','US-CA',async()=>{throw new Error('unavailable')}))
      .rejects.toMatchObject({code:'SERVICE_UNAVAILABLE',status:503})
  })

  it('does not fall back to an older ACTIVE row when the latest market admission is not ACTIVE', async () => {
    const f = poolWith([])
    await expect(resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'US-CA', async () => true))
      .rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
    expect(f.query).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid market codes before database access', async () => {
    const f = poolWith()
    await expect(resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'us-ca', async () => true))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.query).not.toHaveBeenCalled()
  })

  it('sanitizes Neon query failures', async () => {
    const f = poolWith([], new Error('private Neon credentials'))
    await expect(resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'US', async () => true))
      .rejects.toBeInstanceOf(SubscriptionRuntimeError)
    await expect(resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'US', async () => true))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
  })

  it('fails integrity checks for missing tax or PSP decisions', async () => {
    const f = poolWith([{ ...row, tax_decision_ref: null }])
    await expect(resolveActiveCreatorMarketAdmission(f.db, 'creator_01', 'US-CA', async () => true))
      .rejects.toMatchObject({ code: 'INTEGRITY_VIOLATION', status: 500 })
  })
})
