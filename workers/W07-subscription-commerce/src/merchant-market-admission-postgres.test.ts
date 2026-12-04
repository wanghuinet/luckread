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
  policy_hash: 'f'.repeat(64),
  policy_decision_id: 'jprd_policy123456789012',
  product_type: 'SUBSCRIPTION',
  transaction_type: 'INITIAL',
  review_decision_ref: 'w06:decision:approved:123',
  source_references:[{sourceType:'PROVIDER_CAPABILITY',jurisdiction:'US-CA',capabilityType:'TAX_CALCULATION',providerId:'tax-provider',providerReference:'tax-provider:approved:v2',evidenceRef:'pcrd_tax_123456789012'},{sourceType:'PROVIDER_CAPABILITY',jurisdiction:'US-CA',capabilityType:'PAYMENT_PROCESSING',providerId:'psp-provider',providerReference:'psp-route:us-ca',evidenceRef:'pcrd_psp_123456789'}],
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

const resolve = (db: W07WebhookPostgresPool, creator = 'creator_01', market = 'US-CA', review = async () => true, provider = async () => true, policy = async () => true) => resolveActiveCreatorMarketAdmission(db, creator, market, review, provider, policy)

describe('W07 active Creator market admission resolver', () => {
  const verifyProvider=async()=>true
  const resolve=(db:W07WebhookPostgresPool,creator='creator_01',market='US-CA',review=async()=>true,provider=verifyProvider,policy=async()=>true)=>resolveActiveCreatorMarketAdmission(db,creator,market,review,provider,policy)
  it('returns a server-owned active admission with separate product seller and tax collection roles', async () => {
    const f = poolWith()
    const result = await resolve(f.db)
    expect(result).toEqual({
      creatorId: 'creator_01',
      merchantId: 'mrc_' + 'A'.repeat(26),
      marketCode: 'US-CA',
      productType: 'SUBSCRIPTION',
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
      policyHash: 'f'.repeat(64),
      policyDecisionId: 'jprd_policy123456789012',
      reviewDecisionRef: 'w06:decision:approved:123',
      providerCapabilityDecisionRefs:[{capabilityType:'TAX_CALCULATION',providerId:'tax-provider',providerReference:'tax-provider:approved:v2',decisionId:'pcrd_tax_123456789012'},{capabilityType:'PAYMENT_PROCESSING',providerId:'psp-provider',providerReference:'psp-route:us-ca',decisionId:'pcrd_psp_123456789'}],
      sellerEstablishmentCountry: 'US',
      sellerLegalForm: 'LLC',
      sellerTaxResidenceCountry: 'US',
      buyerMarketDeclaration: expect.objectContaining({
        marketCode: 'US-CA',
        evidenceType: 'BUYER_DECLARATION',
        evidenceStatus: 'DECLARED_UNVERIFIED',
        resolvedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      }),
    })
    expect(f.query).toHaveBeenCalledTimes(1)
    const [sql, values] = f.query.mock.calls[0]!
    expect(values).toEqual(['creator_01', 'US-CA', ['MEMBERSHIP', 'SUBSCRIPTION'], 'SUBSCRIPTION'])
    expect(sql).toContain('ORDER BY creator_id, market_code, declaration_version DESC, version DESC')
    expect(sql).toContain("c.status = 'ACTIVE'")
    expect(sql).toContain('q.capability = $4')
    expect(sql).toContain('p.product_type = ANY($3::text[])')
    expect(sql).toContain("p.transaction_type = 'INITIAL'")
    expect(sql).toContain("p.tax_collection_role IN")
    expect(sql).toContain('p.policy_version::text = a.tax_policy_version')
    expect(sql).toContain('p.psp_route_policy_ref = a.psp_route_ref')
  })

  it('rechecks exact tax and PSP capability decisions for the admitted market on every resolution',async()=>{
    const f=poolWith(),verify=vi.fn(async()=>true)
    await resolve(f.db,'creator_01','US-CA',async()=>true,verify)
    expect(verify).toHaveBeenCalledTimes(2)
    expect(verify).toHaveBeenCalledWith({providerId:'tax-provider',capabilityType:'TAX_CALCULATION',marketCode:'US-CA',providerReference:'tax-provider:approved:v2',decisionId:'pcrd_tax_123456789012'})
    expect(verify).toHaveBeenCalledWith({providerId:'psp-provider',capabilityType:'PAYMENT_PROCESSING',marketCode:'US-CA',providerReference:'psp-route:us-ca',decisionId:'pcrd_psp_123456789'})
  })

  it('fails closed when either provider capability decision is revoked, expired or unavailable',async()=>{
    const f=poolWith()
    await expect(resolve(f.db,'creator_01','US-CA',async()=>true,async()=>false)).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND',status:404})
    await expect(resolve(f.db,'creator_01','US-CA',async()=>true,async()=>{throw new Error('provider review unavailable')})).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE',status:503})
  })

  it('uses the PAID_ARTICLE jurisdiction policy and DIGITAL_GOODS seller qualification for one-off sales', async () => {
    const articleRow = { ...row, product_type: 'PAID_ARTICLE', legal_policy_ref: 'jurisdiction:us-ca:article:v1' }
    const f = poolWith([articleRow])
    const policy = vi.fn(async () => true)
    const result = await resolveActiveCreatorMarketAdmission(
      f.db, 'creator_01', 'US-CA', async () => true, async () => true, policy, 'PAID_ARTICLE',
    )
    expect(result.productType).toBe('PAID_ARTICLE')
    expect(f.query.mock.calls[0]![1]).toEqual(['creator_01', 'US-CA', ['PAID_ARTICLE'], 'DIGITAL_GOODS'])
    expect(policy).toHaveBeenCalledWith({
      policyId: 'jurisdiction:us-ca:article:v1', policyVersion: 4, marketCode: 'US-CA',
      productType: 'PAID_ARTICLE', transactionType: 'INITIAL', policyHash: 'f'.repeat(64),
      decisionId: 'jprd_policy123456789012',
    })
  })

  it('rechecks the exact W06 jurisdiction policy decision at each market admission', async () => {
    const f=poolWith(),verify=vi.fn(async()=>true)
    await resolve(f.db,'creator_01','US-CA',async()=>true,async()=>true,verify)
    expect(verify).toHaveBeenCalledWith({policyId:'jurisdiction:us-ca:subscription:v4',policyVersion:4,marketCode:'US-CA',productType:'SUBSCRIPTION',transactionType:'INITIAL',policyHash:'f'.repeat(64),decisionId:'jprd_policy123456789012'})
    await expect(resolve(f.db,'creator_01','US-CA',async()=>true,async()=>true,async()=>false)).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND',status:404})
  })

  it('fails closed when W06 cannot confirm the exact approved decision snapshot', async () => {
    const f=poolWith()
    await expect(resolve(f.db,'creator_01','US-CA',async()=>false))
      .rejects.toMatchObject({code:'RESOURCE_NOT_FOUND',status:404})
  })

  it('fails closed when the W06 decision verifier is unavailable', async () => {
    const f=poolWith()
    await expect(resolve(f.db,'creator_01','US-CA',async()=>{throw new Error('unavailable')}))
      .rejects.toMatchObject({code:'SERVICE_UNAVAILABLE',status:503})
  })

  it('does not fall back to an older ACTIVE row when the latest market admission is not ACTIVE', async () => {
    const f = poolWith([])
    await expect(resolve(f.db))
      .rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
    expect(f.query).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid market codes before database access', async () => {
    const f = poolWith()
    await expect(resolve(f.db,'creator_01','us-ca'))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.query).not.toHaveBeenCalled()
  })

  it('sanitizes Neon query failures', async () => {
    const f = poolWith([], new Error('private Neon credentials'))
    await expect(resolve(f.db,'creator_01','US'))
      .rejects.toBeInstanceOf(SubscriptionRuntimeError)
    await expect(resolve(f.db,'creator_01','US'))
      .rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
  })

  it('fails integrity checks for missing tax or PSP decisions', async () => {
    const f = poolWith([{ ...row, tax_decision_ref: null }])
    await expect(resolve(f.db))
      .rejects.toMatchObject({ code: 'INTEGRITY_VIOLATION', status: 500 })
  })
})


  it('requires exact-market active subscription qualification and current approved INITIAL policy before admission', async () => {
    const f = poolWith()
    await resolve(f.db)
    const sql = f.query.mock.calls[0]![0]
    expect(sql).toContain("q.capability = 'SUBSCRIPTION'")
    expect(sql).toContain("q.jurisdiction_country = split_part(a.market_code, '-', 1)")
    expect(sql).toContain("q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(a.market_code, '-', 2), '')")
    expect(sql).toContain("q.status = 'APPROVED'")
    expect(sql).toContain("(q.expires_at IS NULL OR q.expires_at > now())")
    expect(sql).toContain("p.product_type IN ('MEMBERSHIP', 'SUBSCRIPTION')")
    expect(sql).toContain("p.transaction_type = 'INITIAL'")
    expect(sql).toContain('JOIN jurisdiction_policy_admission_receipts r')
    expect(sql).toContain('r.policy_decision_id AS policy_decision_id')
    expect(sql).toContain('r.tax_provider_reference=p.tax_calculation_provider_ref')
    expect(sql).toContain('r.psp_provider_reference=p.psp_route_policy_ref')
    expect(sql).not.toContain("p.status = 'APPROVED'")
    expect(sql).not.toContain('COALESCE(r.policy_decision_id,p.approval_ref)')
    expect(sql).toContain("p.product_seller_role = 'CREATOR'")
    expect(sql).toContain("p.effective_from <= now()")
    expect(sql).toContain("(p.effective_until IS NULL OR p.effective_until > now())")
    expect(sql).toContain("a.state = 'ACTIVE'")
    expect(sql).toContain("c.version = a.association_version")
    expect(sql).toContain("c.status = 'ACTIVE'")
  })

  it.each([
    ['tax decision', 'tax_decision_ref'],
    ['tax calculation provider', 'tax_calculation_provider_ref'],
    ['PSP route', 'psp_route_ref'],
    ['PSP route policy', 'psp_route_policy_ref'],
    ['legal policy', 'legal_policy_ref'],
    ['W06 review decision', 'review_decision_ref'],
  ])('fails closed when the %s reference is absent', async (_label, field) => {
    const f = poolWith([{ ...row, [field]: null }])
    await expect(resolve(f.db))
      .rejects.toMatchObject({ code: 'INTEGRITY_VIOLATION', status: 500 })
  })

  it('does not admit a market when the exact-market qualification or approved policy join yields no eligible row', async () => {
    const f = poolWith([])
    await expect(resolve(f.db))
      .rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
    const sql = f.query.mock.calls[0]![0]
    expect(sql).toContain('JOIN merchant_qualifications q')
    expect(sql).toContain('JOIN jurisdiction_policy_versions p')
    expect(sql).toContain("p.psp_route_policy_ref = a.psp_route_ref")
  })
