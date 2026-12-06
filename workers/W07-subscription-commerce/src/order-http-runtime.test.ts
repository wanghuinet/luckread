import { describe, expect, it, vi } from 'vitest'
import {
  createCommerceOrder,
  OrderPersistenceError,
  type CreateOrderResult,
  type CommerceOrderData,
  type AuthoritativelyPricedOrder,
  type OrderCreatePersistenceStore,
} from './order-persistence.js'
import { handleCommerceMarketEligibilityRequest, handleCommerceOrderRequest } from './order-http-runtime.js'
import { getCommerceOrderPostgres } from './order-read-postgres.js'
import { issueInvoiceForOrderPostgres } from './billing-document-postgres-persistence.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { ActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js'
import { resolveActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js'
import type { CouponReservation, CouponReservationQuote } from './coupon-reservations-postgres.js'

const env: Parameters<typeof handleCommerceOrderRequest>[2] = {}

const orderData: CommerceOrderData = {
  orderId: 'ord_test_1',
  status: 'CREATED',
  version: 1,
  currency: 'USD',
  subtotalMinor: 1200,
  discountMinor: 0,
  taxMinor: 0,
  totalMinor: 1200,
  items: [{
    itemRef: 'plan_' + 'a'.repeat(64),
    quantity: 1,
    unitAmountMinor: 1200,
    lineSubtotalMinor: 1200,
    lineDiscountMinor: 0,
    lineTaxMinor: 0,
    lineTotalMinor: 1200,
  }],
  createdAt: '2026-10-28T12:00:00.000Z',
  updatedAt: '2026-10-28T12:00:00.000Z',
}

const createResult: CreateOrderResult = { data: orderData, status: 201, replayed: false }

const explicitTestPricing: AuthoritativelyPricedOrder = {
  currency: 'USD',
  items: [{
    itemType: 'MEMBERSHIP_PLAN',
    itemRef: 'plan_' + 'a'.repeat(64),
    itemVersion: '1',
    quantity: 1,
    unitAmountMinor: 1200,
    currency: 'USD',
    lineDiscountMinor: 0,
    lineTaxMinor: 0,
    itemSnapshotJson: JSON.stringify({ planId: 'plan_' + 'a'.repeat(64), planVersion: 1 }),
  }],
}

const explicitMarketAdmission = {
  creatorId: 'creator_01',
  merchantId: 'mrc_' + 'A'.repeat(26),
  marketCode: 'US-CA',
  productType: 'SUBSCRIPTION',
  admissionId: 'mma_01',
  admissionVersion: 3,
  associationVersion: 2,
  declarationVersion: 1,
  productSellerRole: 'CREATOR' as const,
  taxCollectionRole: 'PLATFORM_DEEMED_SUPPLIER' as const,
  taxPolicyVersion: 4,
  taxDecisionRef: 'tax-decision:us-ca:v4',
  taxCalculationProviderRef: 'tax-provider:approved:v2',
  pspRouteRef: 'psp-route:us-ca',
  pspRoutePolicyRef: 'psp-policy:us-ca:v3',
  legalPolicyRef: 'jurisdiction:us-ca:subscription:v4',
  reviewDecisionRef: 'w06:decision:approved:123',
  providerCapabilityDecisionRefs: [{capabilityType:'TAX_CALCULATION',providerId:'tax-provider',providerReference:'tax-provider:approved:v2',decisionId:'pcrd_tax_123456789012'},{capabilityType:'PAYMENT_PROCESSING',providerId:'psp-provider',providerReference:'psp-route:us-ca',decisionId:'pcrd_psp_123456789'}],
  sellerEstablishmentCountry: 'US',
  sellerLegalForm: 'LLC' as const,
  sellerTaxResidenceCountry: 'US',
  buyerMarketDeclaration: { marketCode: 'US-CA', evidenceType: 'BUYER_DECLARATION', evidenceStatus: 'DECLARED_UNVERIFIED', resolvedAt: '2026-10-28T12:00:00.000Z' },
}

function postRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://luckread-w07.internal/commerce/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-LuckRead-Resolved-Buyer-Market': 'US-CA', ...headers },
    body: JSON.stringify(body),
  })
}

function parseResponse(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>
}

function orderCreateStore(): OrderCreatePersistenceStore {
  return {
    async readIdempotencyRow() { return null },
    async persistNewOrder() {
      return {
        statementCount: 5,
        expireChanges: 0,
        claimChanges: 1,
        completionChanges: 1,
        orderChanges: 1,
        lineChanges: [1],
      }
    },
  }
}

function articlePricingForAdmissionTest(articleOfferId: string): AuthoritativelyPricedOrder {
  return {
    currency: 'USD',
    items: [{
      itemType: 'SINGLE_ARTICLE',
      itemRef: articleOfferId,
      itemVersion: '2',
      quantity: 1,
      unitAmountMinor: 499,
      currency: 'USD',
      lineDiscountMinor: 0,
      lineTaxMinor: 0,
      itemSnapshotJson: JSON.stringify({
        offerId: articleOfferId,
        offerVersion: 2,
        contentId: 'article_01',
        contentVersion: '7',
        creatorId: 'creator_01',
        sellerRole: 'CREATOR',
        sellerId: 'creator_01',
        entitlementKey: 'content.purchase',
        sourceType: 'SINGLE_CONTENT_PURCHASE',
        priceMinor: 499,
        currency: 'USD',
        territoryCodes: ['US-CA'],
        rightsDecisionId: 'rights_01',
        rightsDecisionVersion: 1,
        priceDecisionRef: 'price-decision:article:v2',
      }),
    }],
  }
}

describe('W07 read-only commerce market eligibility preflight', () => {
  it('resolves the exact membership plan and buyer market without pricing or persistence', async () => {
    let captured: unknown
    const resolveMarketAdmission = vi.fn(async (input: unknown) => {
      captured = input
      return explicitMarketAdmission
    })
    const response = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_' + 'a'.repeat(64), {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission },
    )
    expect(response?.status).toBe(200)
    expect(response?.headers.get('cache-control')).toBe('no-store')
    expect(captured).toEqual({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] })
    expect(resolveMarketAdmission).toHaveBeenCalledTimes(1)
    const envelope = await parseResponse(response!)
    expect(envelope.data).toMatchObject({ eligible: true, marketCode: 'US-CA' })
    expect(JSON.stringify(envelope)).not.toContain('reviewDecisionRef')
    expect(JSON.stringify(envelope)).not.toContain('taxDecisionRef')
  })

  it('accepts server-resolved buyer-market evidence for a membership trial preflight without exposing admission internals', async () => {
    const serverResolvedAdmission = {
      ...explicitMarketAdmission,
      buyerMarketDeclaration: undefined,
      buyerMarketResolution: {
        marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION' as const,
        evidenceStatus: 'SERVER_RESOLVED' as const, resolvedAt: '2026-12-05T08:00:00.000Z',
      },
    }
    const response = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_' + 'a'.repeat(64), {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission: vi.fn(async () => serverResolvedAdmission) },
    )
    expect(response?.status).toBe(200)
    const envelope = await parseResponse(response!)
    expect(envelope.data).toMatchObject({ eligible: true, marketCode: 'US-CA' })
    expect(JSON.stringify(envelope)).not.toContain('buyerMarketResolution')
    expect(JSON.stringify(envelope)).not.toContain('reviewDecisionRef')
  })

  it('requires trusted edge-resolved evidence for single-article offer eligibility', async () => {
    const offerId = 'aof_' + 'b'.repeat(64)
    const articleAdmission = {
      ...explicitMarketAdmission,
      productType: 'PAID_ARTICLE' as const,
      buyerMarketResolution: {
        marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION' as const,
        evidenceStatus: 'SERVER_RESOLVED' as const, resolvedAt: '2026-12-05T08:00:00.000Z',
      },
    }
    const eligible = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?offerId=' + offerId, {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission: async () => articleAdmission },
    )
    expect(eligible?.status).toBe(200)

    const declarationOnly = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?offerId=' + offerId, {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission: async () => explicitMarketAdmission },
    )
    expect(declarationOnly?.status).toBe(503)
  })

  it('rejects malformed plan or missing trusted market before admission lookup', async () => {
    const resolveMarketAdmission = vi.fn(async () => explicitMarketAdmission)
    const invalidPlan = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_invalid', {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission },
    )
    expect(invalidPlan?.status).toBe(400)
    const missingMarket = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_' + 'a'.repeat(64)),
      { resolveMarketAdmission },
    )
    expect(missingMarket?.status).toBe(400)
    expect(resolveMarketAdmission).not.toHaveBeenCalled()
  })

  it('fails closed when current seller or jurisdiction admission is unavailable', async () => {
    const response = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_' + 'a'.repeat(64), {
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'US-CA' },
      }),
      { resolveMarketAdmission: async () => { throw new OrderPersistenceError('RESOURCE_NOT_FOUND', 404) } },
    )
    expect(response?.status).toBe(404)
  })

  it('rejects non-GET market eligibility requests without admission or side effects', async () => {
    const resolveMarketAdmission = vi.fn(async () => explicitMarketAdmission)
    const response = await handleCommerceMarketEligibilityRequest(
      new Request('https://luckread-w07.internal/commerce/market-eligibility?planId=plan_' + 'a'.repeat(64), {
        method: 'POST',
        headers: { 'X-LuckRead-Resolved-Buyer-Market': 'SG' },
      }),
      { resolveMarketAdmission },
    )
    expect(response?.status).toBe(404)
    expect(response?.headers.get('cache-control')).toBe('no-store')
    expect(resolveMarketAdmission).not.toHaveBeenCalled()
  })
})

describe('private W07 Neon commerce order HTTP handler', () => {
  it('does not claim routes outside the commerce order namespace', async () => {
    await expect(
      handleCommerceOrderRequest(
        new Request('https://luckread-w07.internal/plans'),
        'user_1',
        env,
      ),
    ).resolves.toBeNull()
  })

  it('rejects a missing trusted buyer-market header before admission lookup, pricing or persistence', async () => {
    let persistenceReached = false
    const resolveMarketAdmission = vi.fn(async () => explicitMarketAdmission)
    const resolvePricing = vi.fn(async () => explicitTestPricing)
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3])
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_header_missing_01',
        'X-LuckRead-Resolved-Buyer-Market': '',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolveMarketAdmission,
        resolvePricing,
      },
    )
    expect(response?.status).toBe(503)
    expect(resolveMarketAdmission).not.toHaveBeenCalled()
    expect(resolvePricing).not.toHaveBeenCalled()
    expect(persistenceReached).toBe(false)
  })

  it('rejects an admission or declaration snapshot for a different market before pricing and persistence', async () => {
    let persistenceReached = false
    const resolvePricing = vi.fn(async () => explicitTestPricing)
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3])
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_snapshot_mismatch_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolveMarketAdmission: async () => ({
          ...explicitMarketAdmission,
          marketCode: 'US-NY',
        }),
        resolvePricing,
      },
    )
    expect(response?.status).toBe(503)
    expect(resolvePricing).not.toHaveBeenCalled()
    expect(persistenceReached).toBe(false)
  })

  it('fails closed before order persistence when trusted market admission is unavailable', async () => {
    let persistenceReached = false
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3])
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_gate_missing_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolvePricing: async () => explicitTestPricing,
      },
    )
    expect(response?.status).toBe(503)
    expect(persistenceReached).toBe(false)
  })

  it('stops before pricing and persistence when the creator market is not admitted', async () => {
    let persistenceReached = false
    const resolvePricing = vi.fn(async () => explicitTestPricing)
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3])
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_gate_denied_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolveMarketAdmission: async () => {
          throw new Error('creator market admission denied')
        },
        resolvePricing,
      },
    )
    expect(response?.status).toBe(503)
    expect(resolvePricing).not.toHaveBeenCalled()
    expect(persistenceReached).toBe(false)
  })

  it('resolves the current market admission before pricing and immutable order persistence', async () => {
    const sequence: string[] = []
    const marketRow = {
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
      source_references: [
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'TAX_CALCULATION', providerId: 'tax-provider', providerReference: 'tax-provider:approved:v2', evidenceRef: 'pcrd_tax_123456789012' },
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'PAYMENT_PROCESSING', providerId: 'psp-provider', providerReference: 'psp-route:us-ca', evidenceRef: 'pcrd_psp_123456789' },
      ],
      seller_establishment_country: 'US',
      seller_legal_form: 'LLC',
      seller_tax_residence_country: 'US',
    }
    const marketPool = {
      query: vi.fn(async () => {
        sequence.push('market-query')
        return { rows: [marketRow], rowCount: 1 }
      }),
      connect: vi.fn(),
    } as unknown as W07WebhookPostgresPool
    let capturedSnapshot: Record<string, unknown> | undefined
    let resolvedAdmission: unknown
    const resolveMarketAdmission = async () => {
      sequence.push('market-admission')
      const admission = await resolveActiveCreatorMarketAdmission(
        marketPool,
        'creator_01',
        'US-CA',
        async () => { sequence.push('w06-market-review'); return true },
        async () => { sequence.push('w06-provider-capability'); return true },
        async () => { sequence.push('w06-jurisdiction-policy'); return true },
      )
      const result = {
        ...admission,
        buyerMarketDeclaration: {
          marketCode: 'US-CA',
          evidenceType: 'BUYER_DECLARATION' as const,
          evidenceStatus: 'DECLARED_UNVERIFIED' as const,
          resolvedAt: '2026-12-05T08:00:00.000Z',
        },
      }
      resolvedAdmission = result
      return result
    }
    const resolvePricing = vi.fn(async (_request: unknown, admission: ActiveCreatorMarketAdmission) => {
      sequence.push('pricing')
      expect(admission).toMatchObject({
        creatorId: 'creator_01', merchantId: 'mrc_' + 'A'.repeat(26),
        marketCode: 'US-CA', productType: 'SUBSCRIPTION',
        admissionId: 'mma_01', admissionVersion: 3, associationVersion: 2,
        taxDecisionRef: 'tax-decision:us-ca:v4', pspRouteRef: 'psp-route:us-ca',
      })
      return explicitTestPricing
    })
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      const priced = await args[4](args[3])
      capturedSnapshot = JSON.parse(priced.items[0]!.itemSnapshotJson) as Record<string, unknown>
      sequence.push('persist')
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_admission_resolve_before_persist_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission,
        resolvePricing,
      },
    )

    expect(response?.status).toBe(201)
    expect(marketPool.query).toHaveBeenCalledTimes(1)
    expect(resolvePricing).toHaveBeenCalledTimes(1)
    expect(resolvedAdmission).toMatchObject({
      marketCode: 'US-CA', productType: 'SUBSCRIPTION',
      admissionId: 'mma_01', admissionVersion: 3, associationVersion: 2,
      declarationVersion: 1, productSellerRole: 'CREATOR',
      taxCollectionRole: 'PLATFORM_DEEMED_SUPPLIER',
      taxDecisionRef: 'tax-decision:us-ca:v4',
      pspRouteRef: 'psp-route:us-ca', legalPolicyRef: 'jurisdiction:us-ca:subscription:v4',
    })
    expect(capturedSnapshot?.luckreadMarketAdmission).toMatchObject({
      marketCode: 'US-CA', productType: 'SUBSCRIPTION',
      admissionId: 'mma_01', admissionVersion: 3, associationVersion: 2,
      declarationVersion: 1, productSellerRole: 'CREATOR',
      taxCollectionRole: 'PLATFORM_DEEMED_SUPPLIER',
      taxDecisionRef: 'tax-decision:us-ca:v4',
      pspRouteRef: 'psp-route:us-ca', legalPolicyRef: 'jurisdiction:us-ca:subscription:v4',
      buyerMarketDeclaration: {
        marketCode: 'US-CA', evidenceType: 'BUYER_DECLARATION',
        evidenceStatus: 'DECLARED_UNVERIFIED',
      },
    })
    expect(sequence.indexOf('market-query')).toBeLessThan(sequence.indexOf('pricing'))
    expect(sequence.indexOf('pricing')).toBeLessThan(sequence.indexOf('persist'))
    expect(sequence).toContain('w06-market-review')
    expect(sequence).toContain('w06-provider-capability')
    expect(sequence).toContain('w06-jurisdiction-policy')
  })

  it('passes the admitted market to pricing and snapshots immutable seller/tax/PSP decisions on each line', async () => {
    let capturedSnapshot: Record<string, unknown> | undefined
    let capturedAdmission: unknown
    const mockCreate = (async (...args: Parameters<typeof createCommerceOrder>) => {
      const priced = await args[4](args[3])
      capturedSnapshot = JSON.parse(priced.items[0]!.itemSnapshotJson) as Record<string, unknown>
      return createResult
    }) as typeof createCommerceOrder
    const resolvePricing = vi.fn(async (_request: unknown, admission: ActiveCreatorMarketAdmission) => {
      capturedAdmission = admission
      return explicitTestPricing
    })
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'market_snapshot_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder: mockCreate,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing,
      },
    )

    expect(response?.status).toBe(201)
    expect(resolvePricing).toHaveBeenCalledTimes(1)
    expect(capturedAdmission).toEqual(explicitMarketAdmission)
    expect(capturedSnapshot?.luckreadMarketAdmission).toEqual(explicitMarketAdmission)
    expect(capturedSnapshot?.luckreadMarketAdmission).toMatchObject({providerCapabilityDecisionRefs:explicitMarketAdmission.providerCapabilityDecisionRefs})
    expect(capturedSnapshot?.luckreadMarketAdmission).toMatchObject({ buyerMarketDeclaration: { marketCode: 'US-CA', evidenceType: 'BUYER_DECLARATION', evidenceStatus: 'DECLARED_UNVERIFIED' } })
  })

  it('requires and snapshots trusted edge market evidence for single-article orders', async () => {
    const articleOfferId = 'aof_' + 'f'.repeat(64)
    const articlePricing: AuthoritativelyPricedOrder = {
      currency: 'USD',
      items: [{
        itemType: 'SINGLE_ARTICLE',
        itemRef: articleOfferId,
        itemVersion: '2',
        quantity: 1,
        unitAmountMinor: 499,
        currency: 'USD',
        lineDiscountMinor: 0,
        lineTaxMinor: 0,
        itemSnapshotJson: JSON.stringify({
          offerId: articleOfferId, offerVersion: 2, contentId: 'article_01',
          contentVersion: '7', creatorId: 'creator_01', sellerRole: 'CREATOR',
          sellerId: 'creator_01', entitlementKey: 'content.purchase',
          sourceType: 'SINGLE_CONTENT_PURCHASE', priceMinor: 499, currency: 'USD',
          territoryCodes: ['US-CA'], rightsDecisionId: 'rights_01',
          rightsDecisionVersion: 1, priceDecisionRef: null,
        }),
      }],
    }
    const articleAdmission = {
      ...explicitMarketAdmission,
      productType: 'PAID_ARTICLE' as const,
      buyerMarketResolution: {
        marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION' as const,
        evidenceStatus: 'SERVER_RESOLVED' as const, resolvedAt: '2026-12-05T08:00:00.000Z',
      },
    }
    let capturedSnapshot: Record<string, unknown> | undefined
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      const priced = await args[4](args[3])
      capturedSnapshot = JSON.parse(priced.items[0]!.itemSnapshotJson) as Record<string, unknown>
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: articleOfferId, quantity: 1 }] }, {
        'Idempotency-Key': 'article_edge_market_snapshot_01',
      }),
      'buyer_01',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => articleAdmission,
        resolvePricing: async () => articlePricing,
      },
    )
    expect(response?.status).toBe(201)
    expect(capturedSnapshot?.luckreadMarketAdmission).toMatchObject({
      marketCode: 'US-CA', productType: 'PAID_ARTICLE',
      buyerMarketResolution: {
        marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION',
        evidenceStatus: 'SERVER_RESOLVED',
      },
    })
    expect(capturedSnapshot?.luckreadMarketAdmission).not.toHaveProperty('buyerMarketDeclaration')
  })

  it('uses the real PAID_ARTICLE market resolver before pricing and order persistence', async () => {
    const sequence: string[] = []
    const articleOfferId = 'aof_' + 'f'.repeat(64)
    const marketRow = {
      admission_id: 'mma_article_01',
      creator_id: 'creator_01',
      merchant_id: 'mrc_' + 'A'.repeat(26),
      market_code: 'US-CA',
      admission_version: 3,
      association_version: 2,
      declaration_version: 1,
      product_seller_role: 'CREATOR',
      tax_collection_role: 'PLATFORM_DEEMED_SUPPLIER',
      tax_policy_version: 4,
      tax_decision_ref: 'tax-decision:us-ca:article:v4',
      tax_calculation_provider_ref: 'tax-provider:approved:v2',
      psp_route_ref: 'psp-route:us-ca',
      psp_route_policy_ref: 'psp-policy:us-ca:v3',
      legal_policy_ref: 'jurisdiction:us-ca:article:v1',
      policy_hash: 'f'.repeat(64),
      policy_decision_id: 'jprd_policy123456789012',
      product_type: 'PAID_ARTICLE',
      transaction_type: 'INITIAL',
      review_decision_ref: 'w06:decision:approved:article:123',
      source_references: [
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'TAX_CALCULATION', providerId: 'tax-provider', providerReference: 'tax-provider:approved:v2', evidenceRef: 'pcrd_tax_123456789012' },
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'PAYMENT_PROCESSING', providerId: 'psp-provider', providerReference: 'psp-route:us-ca', evidenceRef: 'pcrd_psp_123456789' },
      ],
      seller_establishment_country: 'US',
      seller_legal_form: 'LLC',
      seller_tax_residence_country: 'US',
    }
    const marketPool = {
      query: vi.fn(async () => {
        sequence.push('market-query')
        return { rows: [marketRow], rowCount: 1 }
      }),
      connect: vi.fn(),
    } as unknown as W07WebhookPostgresPool
    const articlePricing: AuthoritativelyPricedOrder = {
      currency: 'USD',
      items: [{
        itemType: 'SINGLE_ARTICLE',
        itemRef: articleOfferId,
        itemVersion: '2',
        quantity: 1,
        unitAmountMinor: 499,
        currency: 'USD',
        lineDiscountMinor: 0,
        lineTaxMinor: 0,
        itemSnapshotJson: JSON.stringify({
          offerId: articleOfferId, offerVersion: 2, contentId: 'article_01',
          contentVersion: '7', creatorId: 'creator_01', sellerRole: 'CREATOR',
          sellerId: 'creator_01', entitlementKey: 'content.purchase',
          sourceType: 'SINGLE_CONTENT_PURCHASE', priceMinor: 499, currency: 'USD',
          territoryCodes: ['US-CA'], rightsDecisionId: 'rights_01',
          rightsDecisionVersion: 1, priceDecisionRef: 'price-decision:article:v2',
        }),
      }],
    }
    let capturedSnapshot: Record<string, unknown> | undefined
    let persistenceReached = false
    const resolveMarketAdmission = async () => {
      sequence.push('market-admission')
      const admission = await resolveActiveCreatorMarketAdmission(
        marketPool,
        'creator_01',
        'US-CA',
        async () => { sequence.push('w06-market-review'); return true },
        async () => { sequence.push('w06-provider-capability'); return true },
        async () => { sequence.push('w06-jurisdiction-policy'); return true },
        'PAID_ARTICLE',
      )
      return {
        ...admission,
        buyerMarketResolution: {
          marketCode: 'US-CA',
          evidenceType: 'EDGE_GEOLOCATION' as const,
          evidenceStatus: 'SERVER_RESOLVED' as const,
          resolvedAt: '2026-12-05T08:00:00.000Z',
        },
      }
    }
    const resolvePricing = vi.fn(async (_request: unknown, admission: ActiveCreatorMarketAdmission) => {
      sequence.push('pricing')
      expect(admission).toMatchObject({
        creatorId: 'creator_01',
        marketCode: 'US-CA',
        productType: 'PAID_ARTICLE',
        taxDecisionRef: 'tax-decision:us-ca:article:v4',
        pspRouteRef: 'psp-route:us-ca',
        legalPolicyRef: 'jurisdiction:us-ca:article:v1',
      })
      return articlePricing
    })
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      const priced = await args[4](args[3])
      capturedSnapshot = JSON.parse(priced.items[0]!.itemSnapshotJson) as Record<string, unknown>
      sequence.push('persist')
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder

    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: articleOfferId, quantity: 1 }] }, {
        'Idempotency-Key': 'paid_article_market_admission_real_resolver_01',
      }),
      'buyer_01',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission,
        resolvePricing,
      },
    )

    expect(response?.status).toBe(201)
    expect(marketPool.query).toHaveBeenCalledOnce()
    expect(resolvePricing).toHaveBeenCalledOnce()
    expect(persistenceReached).toBe(true)
    expect(capturedSnapshot?.luckreadMarketAdmission).toMatchObject({
      marketCode: 'US-CA',
      productType: 'PAID_ARTICLE',
      admissionId: 'mma_article_01',
      taxDecisionRef: 'tax-decision:us-ca:article:v4',
      pspRouteRef: 'psp-route:us-ca',
      legalPolicyRef: 'jurisdiction:us-ca:article:v1',
      buyerMarketResolution: {
        marketCode: 'US-CA',
        evidenceType: 'EDGE_GEOLOCATION',
        evidenceStatus: 'SERVER_RESOLVED',
      },
    })
    expect(capturedSnapshot?.luckreadMarketAdmission).not.toHaveProperty('buyerMarketDeclaration')
    expect(sequence.indexOf('market-query')).toBeLessThan(sequence.indexOf('pricing'))
    expect(sequence.indexOf('pricing')).toBeLessThan(sequence.indexOf('persist'))
    expect(sequence).toContain('w06-market-review')
    expect(sequence).toContain('w06-provider-capability')
    expect(sequence).toContain('w06-jurisdiction-policy')
  })

  it('blocks PAID_ARTICLE order pricing and persistence when current W06 jurisdiction policy admission is denied', async () => {
    const articleOfferId = 'aof_' + 'f'.repeat(64)
    const marketRow = {
      admission_id: 'mma_article_01',
      creator_id: 'creator_01',
      merchant_id: 'mrc_' + 'A'.repeat(26),
      market_code: 'US-CA',
      admission_version: 3,
      association_version: 2,
      declaration_version: 1,
      product_seller_role: 'CREATOR',
      tax_collection_role: 'PLATFORM_DEEMED_SUPPLIER',
      tax_policy_version: 4,
      tax_decision_ref: 'tax-decision:us-ca:article:v4',
      tax_calculation_provider_ref: 'tax-provider:approved:v2',
      psp_route_ref: 'psp-route:us-ca',
      psp_route_policy_ref: 'psp-policy:us-ca:v3',
      legal_policy_ref: 'jurisdiction:us-ca:article:v1',
      policy_hash: 'f'.repeat(64),
      policy_decision_id: 'jprd_policy123456789012',
      product_type: 'PAID_ARTICLE',
      transaction_type: 'INITIAL',
      review_decision_ref: 'w06:decision:approved:article:123',
      source_references: [
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'TAX_CALCULATION', providerId: 'tax-provider', providerReference: 'tax-provider:approved:v2', evidenceRef: 'pcrd_tax_123456789012' },
        { sourceType: 'PROVIDER_CAPABILITY', jurisdiction: 'US-CA', capabilityType: 'PAYMENT_PROCESSING', providerId: 'psp-provider', providerReference: 'psp-route:us-ca', evidenceRef: 'pcrd_psp_123456789' },
      ],
      seller_establishment_country: 'US',
      seller_legal_form: 'LLC',
      seller_tax_residence_country: 'US',
    }
    const marketPool = {
      query: vi.fn(async () => ({ rows: [marketRow], rowCount: 1 })),
      connect: vi.fn(),
    } as unknown as W07WebhookPostgresPool
    const resolvePricing = vi.fn(async () => articlePricingForAdmissionTest(articleOfferId))
    let persistenceReached = false
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3])
      persistenceReached = true
      return createResult
    }) as typeof createCommerceOrder

    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: articleOfferId, quantity: 1 }] }, {
        'Idempotency-Key': 'paid_article_policy_denied_01',
      }),
      'buyer_01',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolveMarketAdmission: async () => resolveActiveCreatorMarketAdmission(
          marketPool,
          'creator_01',
          'US-CA',
          async () => true,
          async () => true,
          async () => false,
          'PAID_ARTICLE',
        ),
        resolvePricing,
      },
    )

    expect(response?.status).toBe(404)
    expect(resolvePricing).not.toHaveBeenCalled()
    expect(persistenceReached).toBe(false)
  })

  it('creates an order using the authenticated principal, Neon order store and idempotent PostgreSQL invoice issuance', async () => {
    let captured: Parameters<typeof createCommerceOrder> | undefined
    let invoiceCall: Parameters<typeof issueInvoiceForOrderPostgres> | undefined
    const postgresPool = {} as W07WebhookPostgresPool
    const postgresStore = orderCreateStore()
    const mockCreate = (async (...args: Parameters<typeof createCommerceOrder>) => {
      captured = args
      return createResult
    }) as typeof createCommerceOrder
    const mockInvoice = (async (...args: Parameters<typeof issueInvoiceForOrderPostgres>) => {
      invoiceCall = args
      return {} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>
    }) as typeof issueInvoiceForOrderPostgres

    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'purchase_attempt_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => postgresPool,
        getOrderCreateStore: () => postgresStore,
        createOrder: mockCreate,
        issueInvoice: mockInvoice,
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => explicitTestPricing,
      },
    )

    expect(response?.status).toBe(201)
    expect(captured?.[0]).toBe(postgresStore)
    expect(captured?.[1]).toBe('user_42')
    expect(captured?.[2]).toBe('purchase_attempt_01')
    expect(captured?.[3]).toEqual({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] })
    expect(invoiceCall?.slice(0, 2)).toEqual([postgresPool, 'user_42'])
    expect(invoiceCall?.[2]).toBe(orderData.orderId)
    const envelope = await parseResponse(response!)
    expect(envelope.data).toEqual(orderData)
    expect(envelope.requestId).toMatch(/^req_/)
    expect(JSON.stringify(envelope)).not.toContain('customerId')
    expect(JSON.stringify(envelope)).not.toContain('itemSnapshotJson')
  })

  it('reserves a founding seat before order persistence and attaches the finance order reference', async () => {
    const reservationRow = {
      reservation_id: 'fres_0123456789abcdef0123456789abcdef',
      plan_id: 'plan_' + 'a'.repeat(64),
      plan_version: 1,
      subscriber_id: 'user_42',
      order_reference: null,
      state: 'HELD',
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    const attachedRow = { ...reservationRow, order_reference: orderData.orderId };
    const transactionSql: string[] = [];
    const client = {
      async query(sql: string) {
        transactionSql.push(sql);
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: null };
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT plan_id FROM membership_plans')) return { rows: [{ plan_id: reservationRow.plan_id }], rowCount: 1 };
        if (sql.includes('FROM membership_founding_reservations WHERE subscriber_id')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.current_version')) return { rows: [{
          current_version: 1, offer_kind: 'FOUNDING', founding_capacity: 10, min_capacity: 10, max_capacity: 10,
        }], rowCount: 1 };
        if (sql.includes('COUNT(*)::integer AS occupied')) return { rows: [{ occupied: 0 }], rowCount: 1 };
        if (sql.includes('INSERT INTO membership_founding_reservations')) return { rows: [reservationRow], rowCount: 1 };
        if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return { rows: [reservationRow], rowCount: 1 };
        if (sql.includes('UPDATE membership_founding_reservations SET order_reference')) return { rows: [attachedRow], rowCount: 1 };
        if (sql.includes("UPDATE membership_founding_reservations SET state = 'EXPIRED'")) return { rows: [], rowCount: 0 };
        throw new Error('unexpected founding reservation SQL: ' + sql);
      },
      release() {},
    };
    const membershipPool = {
      async query(sql: string) {
        if (sql.includes("WHERE state = 'HELD' AND expires_at <= $1")) return { rows: [], rowCount: 0 };
        if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) {
          return { rows: [reservationRow], rowCount: 1 };
        }
        throw new Error('unexpected membership pool query: ' + sql);
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    const foundingPricing: AuthoritativelyPricedOrder = {
      currency: 'USD',
      items: [{
        ...explicitTestPricing.items[0]!,
        itemSnapshotJson: JSON.stringify({
          planId: 'plan_' + 'a'.repeat(64),
          planVersion: 1,
          priceMinor: 1200,
          priceMode: 'FIXED',
          offerKind: 'FOUNDING',
          foundingCapacity: 10,
          currency: 'USD',
        }),
      }],
    };
    let capturedPricing: AuthoritativelyPricedOrder | undefined;
    const mockCreate = (async (...args: Parameters<typeof createCommerceOrder>) => {
      capturedPricing = await args[4]({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] });
      return createResult;
    }) as typeof createCommerceOrder;
    const postgresPool = {} as W07WebhookPostgresPool;
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'founding_purchase_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => postgresPool,
        getMembershipPool: () => membershipPool,
        getOrderCreateStore: () => orderCreateStore(),
        createOrder: mockCreate,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => foundingPricing,
      },
    );
    expect(response?.status).toBe(201);
    expect(transactionSql[0]).toBe('BEGIN');
    expect(transactionSql.findIndex((sql) => sql.includes('SELECT plan_id FROM membership_plans')))
      .toBeLessThan(transactionSql.findIndex((sql) => sql.includes('COUNT(*)::integer AS occupied')));
    expect(transactionSql.some((sql) => sql.includes('INSERT INTO membership_founding_reservations'))).toBe(true);
    expect(transactionSql.some((sql) => sql.includes('UPDATE membership_founding_reservations SET order_reference'))).toBe(true);
    expect(JSON.parse(capturedPricing!.items[0]!.itemSnapshotJson)).toMatchObject({
      offerKind: 'FOUNDING',
      foundingCapacity: 10,
      foundingReservationId: reservationRow.reservation_id,
    });
  });

  it('reserves a founding seat for a flexible founding price and snapshots the selected amount', async () => {
    const reservationRow = {
      reservation_id: 'fres_0123456789abcdef0123456789abcdef',
      plan_id: 'plan_' + 'a'.repeat(64),
      plan_version: 1,
      subscriber_id: 'user_42',
      order_reference: null,
      state: 'HELD',
      expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    const attachedRow = { ...reservationRow, order_reference: orderData.orderId };
    const transactionSql: string[] = [];
    const client = {
      async query(sql: string) {
        transactionSql.push(sql);
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: null };
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
        if (sql.includes('SELECT plan_id FROM membership_plans')) return { rows: [{ plan_id: reservationRow.plan_id }], rowCount: 1 };
        if (sql.includes('FROM membership_founding_reservations WHERE subscriber_id')) return { rows: [], rowCount: 0 };
        if (sql.includes('SELECT p.current_version')) return { rows: [{
          current_version: 1, offer_kind: 'FOUNDING', founding_capacity: 10, min_capacity: 10, max_capacity: 10,
        }], rowCount: 1 };
        if (sql.includes('COUNT(*)::integer AS occupied')) return { rows: [{ occupied: 0 }], rowCount: 1 };
        if (sql.includes('INSERT INTO membership_founding_reservations')) return { rows: [reservationRow], rowCount: 1 };
        if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) return { rows: [reservationRow], rowCount: 1 };
        if (sql.includes('UPDATE membership_founding_reservations SET order_reference')) return { rows: [attachedRow], rowCount: 1 };
        if (sql.includes("UPDATE membership_founding_reservations SET state = 'EXPIRED'")) return { rows: [], rowCount: 0 };
        throw new Error('unexpected founding reservation SQL: ' + sql);
      },
      release() {},
    };
    const membershipPool = {
      async query(sql: string) {
        if (sql.includes("WHERE state = 'HELD' AND expires_at <= $1")) return { rows: [], rowCount: 0 };
        if (sql.includes('WHERE subscriber_id = $1 AND idempotency_key = $2')) {
          return { rows: [reservationRow], rowCount: 1 };
        }
        throw new Error('unexpected membership pool query: ' + sql);
      },
      async connect() { return client; },
    } as unknown as W07WebhookPostgresPool;
    const foundingPricing: AuthoritativelyPricedOrder = {
      currency: 'USD',
      items: [{
        ...explicitTestPricing.items[0]!,
        unitAmountMinor: 3200,
        itemSnapshotJson: JSON.stringify({
          planId: 'plan_' + 'a'.repeat(64),
          planVersion: 1,
          priceMinor: null,
          priceMode: 'FLEXIBLE',
          minimumPriceMinor: 1500,
          suggestedPriceMinor: 2500,
          maximumPriceMinor: 5000,
          selectedAmountMinor: 3200,
          offerKind: 'FOUNDING',
          foundingCapacity: 10,
          currency: 'USD',
        }),
      }],
    };
    let capturedPricing: AuthoritativelyPricedOrder | undefined;
    const mockCreate = (async (...args: Parameters<typeof createCommerceOrder>) => {
      capturedPricing = await args[4]({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] });
      return createResult;
    }) as typeof createCommerceOrder;
    const postgresPool = {} as W07WebhookPostgresPool;
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'founding_purchase_01',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => postgresPool,
        getMembershipPool: () => membershipPool,
        getOrderCreateStore: () => orderCreateStore(),
        createOrder: mockCreate,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => foundingPricing,
      },
    );
    expect(response?.status).toBe(201);
    expect(transactionSql[0]).toBe('BEGIN');
    expect(transactionSql.findIndex((sql) => sql.includes('SELECT plan_id FROM membership_plans')))
      .toBeLessThan(transactionSql.findIndex((sql) => sql.includes('COUNT(*)::integer AS occupied')));
    expect(transactionSql.some((sql) => sql.includes('INSERT INTO membership_founding_reservations'))).toBe(true);
    expect(transactionSql.some((sql) => sql.includes('UPDATE membership_founding_reservations SET order_reference'))).toBe(true);
    expect(capturedPricing!.items[0]).toMatchObject({ unitAmountMinor: 3200, currency: 'USD' });
    expect(JSON.parse(capturedPricing!.items[0]!.itemSnapshotJson)).toMatchObject({
      priceMinor: null,
      priceMode: 'FLEXIBLE',
      minimumPriceMinor: 1500,
      suggestedPriceMinor: 2500,
      maximumPriceMinor: 5000,
      selectedAmountMinor: 3200,
      offerKind: 'FOUNDING',
      foundingCapacity: 10,
      foundingReservationId: reservationRow.reservation_id,
    });
  });

  it('reserves coupon capacity before discounted pricing and attaches the immutable reservation to the created order', async () => {
    const sequence: string[] = [];
    const couponCode = 'LR' + 'A'.repeat(48);
    const reservation: CouponReservation = {
      reservationId: 'cpr_' + 'a'.repeat(32), couponId: 'cpn_' + 'b'.repeat(26),
      couponVersion: 3, issuerType: 'CREATOR', issuerId: 'creator_01',
      discountMethod: 'PERCENT_BPS', discountValue: 2000, refundPolicy: 'NO_RESTORE',
      buyerId: 'user_42', productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_' + 'a'.repeat(64), itemVersion: '1', marketCode: 'US-CA',
      currency: 'USD', subtotalMinor: 1200, discountMinor: 240,
      state: 'RESERVED', orderId: null, expiresAt: '2026-12-06T07:00:00.000Z', replayed: false,
    };
    const quote: CouponReservationQuote = {
      couponId: reservation.couponId, couponVersion: 3, issuerType: 'CREATOR',
      issuerId: 'creator_01', productType: 'MEMBERSHIP_PLAN', itemRef: reservation.itemRef,
      currency: 'USD', discountMethod: 'PERCENT_BPS', discountValue: 2000,
      subtotalMinor: 1200, discountMinor: 240, marketCode: 'US-CA',
    };
    const resolvePricing = vi.fn(async (_input: unknown, _admission: typeof explicitMarketAdmission, discounts?: readonly number[]) => {
      sequence.push(discounts ? 'discounted-pricing' : 'gross-pricing');
      return {
        ...explicitTestPricing,
        items: [{
          ...explicitTestPricing.items[0]!,
          lineDiscountMinor: discounts?.[0] ?? 0,
          itemSnapshotJson: JSON.stringify({ planId: reservation.itemRef, planVersion: 1 }),
        }],
      };
    });
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      const priced = await args[4](args[3]);
      sequence.push('persist-order');
      expect(priced.items[0]?.lineDiscountMinor).toBe(240);
      expect(JSON.parse(priced.items[0]!.itemSnapshotJson)).toMatchObject({
        luckreadCoupon: {
          couponId: reservation.couponId, couponVersion: 3,
          reservationId: reservation.reservationId, discountMinor: 240,
          subtotalMinor: 1200, currency: 'USD', marketCode: 'US-CA',
          refundPolicy: 'NO_RESTORE',
        },
      });
      return createResult;
    }) as typeof createCommerceOrder;
    const preview = vi.fn(async () => { sequence.push('preview'); return quote; });
    const reserve = vi.fn(async () => { sequence.push('reserve'); return reservation; });
    const audit = vi.fn(async (_env: unknown, _request: Request, _principal: string, body: Readonly<Record<string, unknown>>) => {
      sequence.push(String(body.operation));
      return String(body.eventId);
    });
    const attach = vi.fn(async (_db: W07WebhookPostgresPool, input: { orderId: string }) => {
      sequence.push('attach-order');
      return { ...reservation, state: 'ORDER_ATTACHED' as const, orderId: input.orderId };
    });
    const response = await handleCommerceOrderRequest(
      postRequest({ couponCode, items: [{ itemRef: reservation.itemRef, quantity: 1 }] }, {
        'Idempotency-Key': 'coupon_checkout_reservation_01',
        'X-LuckRead-Principal-Layer': 'L3',
        'X-LuckRead-Resolved-Buyer-Market': 'US-CA',
      }),
      'user_42', env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getMembershipPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing, previewCoupon: preview, reserveCoupon: reserve,
        attachCouponOrder: attach,
        reconcileCouponHolds: vi.fn(async () => { sequence.push('reconcile-expired'); }),
        writeCouponLifecycleAudit: audit,
      },
    );
    expect(response?.status).toBe(201);
    expect(resolvePricing).toHaveBeenCalledTimes(2);
    expect(reserve).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      couponCode, buyerId: 'user_42', creatorId: 'creator_01',
      productType: 'MEMBERSHIP_PLAN', itemRef: reservation.itemRef,
    }));
    expect(attach).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      reservationId: reservation.reservationId, orderId: createResult.data.orderId,
      actorId: 'user_42', w06AuditEventId: 'evt_coupon_order_attached_' + reservation.reservationId,
    }));
    expect(sequence.indexOf('reserve')).toBeLessThan(sequence.indexOf('discounted-pricing'));
    expect(sequence.indexOf('discounted-pricing')).toBeLessThan(sequence.indexOf('persist-order'));
    expect(sequence.indexOf('persist-order')).toBeLessThan(sequence.indexOf('attach-order'));
  });

  it('retains the coupon hold when discounted pricing fails before order persistence', async () => {
    const couponCode = 'LR' + 'C'.repeat(48);
    const reservation: CouponReservation = {
      reservationId: 'cpr_' + 'm'.repeat(32), couponId: 'cpn_' + 'n'.repeat(26),
      couponVersion: 1, issuerType: 'CREATOR', issuerId: 'creator_01',
      discountMethod: 'PERCENT_BPS', discountValue: 1500, refundPolicy: 'NO_RESTORE',
      buyerId: 'user_42', productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_' + 'a'.repeat(64), itemVersion: '1', marketCode: 'US-CA',
      currency: 'USD', subtotalMinor: 1200, discountMinor: 180,
      state: 'RESERVED', orderId: null, expiresAt: '2026-12-06T07:00:00.000Z', replayed: false,
    };
    const quote: CouponReservationQuote = {
      couponId: reservation.couponId, couponVersion: 1, issuerType: 'CREATOR',
      issuerId: 'creator_01', productType: 'MEMBERSHIP_PLAN', itemRef: reservation.itemRef,
      currency: 'USD', discountMethod: 'PERCENT_BPS', discountValue: 1500,
      subtotalMinor: 1200, discountMinor: 180, marketCode: 'US-CA',
    };
    const resolvePricing = vi.fn()
      .mockResolvedValueOnce(explicitTestPricing)
      .mockRejectedValueOnce(new Error('discount tax authority unavailable'));
    const reserve = vi.fn(async () => reservation);
    const attach = vi.fn();
    let persistenceReached = false;
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      await args[4](args[3]);
      persistenceReached = true;
      return createResult;
    }) as typeof createCommerceOrder;
    const response = await handleCommerceOrderRequest(
      postRequest({ couponCode, items: [{ itemRef: reservation.itemRef, quantity: 1 }] }, {
        'Idempotency-Key': 'coupon_checkout_discount_failure_01',
      }),
      'user_42', env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getMembershipPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing,
        previewCoupon: vi.fn(async () => quote),
        reserveCoupon: reserve,
        attachCouponOrder: attach,
        reconcileCouponHolds: vi.fn(async () => undefined),
        writeCouponLifecycleAudit: vi.fn(async (_env: unknown, _request: Request, _principal: string, body: Readonly<Record<string, unknown>>) => String(body.eventId)),
      },
    );
    expect(response?.status).toBe(503);
    expect(reserve).toHaveBeenCalledOnce();
    expect(resolvePricing).toHaveBeenCalledTimes(2);
    expect(attach).not.toHaveBeenCalled();
    expect(persistenceReached).toBe(false);
  });

  it('replays an already attached coupon order without repricing or reserving capacity again', async () => {
    const couponCode = 'LR' + 'B'.repeat(48);
    const reservation: CouponReservation = {
      reservationId: 'cpr_' + 'j'.repeat(32), couponId: 'cpn_' + 'k'.repeat(26),
      couponVersion: 2, issuerType: 'CREATOR', issuerId: 'creator_01',
      discountMethod: 'FIXED_AMOUNT', discountValue: 100, refundPolicy: 'NO_RESTORE',
      buyerId: 'user_42', productType: 'MEMBERSHIP_PLAN',
      itemRef: 'plan_' + 'a'.repeat(64), itemVersion: '1', marketCode: 'US-CA',
      currency: 'USD', subtotalMinor: 1200, discountMinor: 100,
      state: 'ORDER_ATTACHED', orderId: createResult.data.orderId,
      expiresAt: '2026-12-06T07:00:00.000Z', replayed: true,
    };
    const resolveMarketAdmission = vi.fn(async () => explicitMarketAdmission);
    const resolvePricing = vi.fn(async () => explicitTestPricing);
    const preview = vi.fn();
    const reserve = vi.fn();
    const attach = vi.fn();
    const getByIdempotency = vi.fn(async () => reservation);
    const replay = { ...createResult, status: 200 as const, replayed: true };
    const createOrder = vi.fn(async () => replay) as unknown as typeof createCommerceOrder;
    const response = await handleCommerceOrderRequest(
      postRequest({ couponCode, items: [{ itemRef: reservation.itemRef, quantity: 1 }] }, {
        'Idempotency-Key': 'coupon_checkout_replay_01',
      }),
      'user_42', env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getMembershipPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission, resolvePricing,
        previewCoupon: preview as unknown as typeof import('./coupon-reservations-postgres.js').previewCouponReservation,
        reserveCoupon: reserve as unknown as typeof import('./coupon-reservations-postgres.js').reserveCouponCapacity,
        attachCouponOrder: attach as unknown as typeof import('./coupon-reservations-postgres.js').attachCouponReservationOrder,
        getCouponByIdempotency: getByIdempotency,
      },
    );
    expect(response?.status).toBe(200);
    expect(resolveMarketAdmission).not.toHaveBeenCalled();
    expect(resolvePricing).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
    expect(getByIdempotency).toHaveBeenCalledWith(expect.anything(), 'user_42', 'coupon_checkout_replay_01');
  });

  it('fails closed if either Neon store or finance pool is unavailable before writing an Order', async () => {
    let writes = 0
    const mockCreate = (async () => {
      writes += 1
      return createResult
    }) as unknown as typeof createCommerceOrder

    const missingStore = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'purchase_attempt_02',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => ({} as W07WebhookPostgresPool),
        getOrderCreateStore: () => undefined,
        createOrder: mockCreate,
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => explicitTestPricing,
      },
    )
    const missingPool = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'purchase_attempt_03',
      }),
      'user_42',
      env,
      {
        getPostgresPool: () => undefined,
        getOrderCreateStore: () => orderCreateStore(),
        createOrder: mockCreate,
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => explicitTestPricing,
      },
    )

    expect(missingStore?.status).toBe(503)
    expect(missingPool?.status).toBe(503)
    expect(writes).toBe(0)
  })

  it('keeps order creation disabled when no authoritative discount/tax pricing adapter is wired', async () => {
    let writes = 0
    const mockCreate = (async () => {
      writes += 1
      return createResult
    }) as unknown as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }, {
        'Idempotency-Key': 'purchase_attempt_04',
      }),
      'user_42',
      env,
      { createOrder: mockCreate },
    )

    expect(response?.status).toBe(503)
    expect(await parseResponse(response!)).toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    })
    expect(writes).toBe(0)
  })

  it('fails closed on missing Idempotency-Key before attempting Neon access', async () => {
    const getPostgresPool = vi.fn()
    const getOrderCreateStore = vi.fn()
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] }),
      'user_42',
      env,
      { getPostgresPool, getOrderCreateStore },
    )

    expect(response?.status).toBe(428)
    expect(await parseResponse(response!)).toMatchObject({
      error: { code: 'PRECONDITION_REQUIRED' },
    })
    expect(getPostgresPool).not.toHaveBeenCalled()
    expect(getOrderCreateStore).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON and non-JSON content types before calling persistence', async () => {
    const malformed = new Request('https://luckread-w07.internal/commerce/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': 'key_01' },
      body: '{"items":',
    })
    const malformedResponse = await handleCommerceOrderRequest(malformed, 'user_42', env)
    expect(malformedResponse?.status).toBe(400)
    expect(await parseResponse(malformedResponse!)).toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    })

    const wrongType = new Request('https://luckread-w07.internal/commerce/orders', {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'Idempotency-Key': 'key_01' },
      body: '{"items":[]}',
    })
    expect((await handleCommerceOrderRequest(wrongType, 'user_42', env))?.status).toBe(400)
  })

  it('rejects oversized streamed bodies before invoking order persistence', async () => {
    let writes = 0
    const mockCreate = (async () => {
      writes += 1
      return createResult
    }) as unknown as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ padded: 'x'.repeat(17_000) }, { 'Idempotency-Key': 'key_01' }),
      'user_42',
      env,
      { createOrder: mockCreate },
    )
    expect(response?.status).toBe(400)
    expect(writes).toBe(0)
  })

  it('rejects more than the maximum order line count before resolving Neon stores or pricing', async () => {
    const getPostgresPool = vi.fn()
    const getOrderCreateStore = vi.fn()
    const resolvePricing = vi.fn(async () => explicitTestPricing)
    const items = Array.from({ length: 51 }, (_, index) => ({
      itemRef: 'item_' + String(index).padStart(3, '0'),
      quantity: 1,
    }))

    const response = await handleCommerceOrderRequest(
      postRequest({ items }, { 'Idempotency-Key': 'too_many_lines_01' }),
      'user_42',
      env,
      { getPostgresPool, getOrderCreateStore, resolvePricing },
    )

    expect(response?.status).toBe(400)
    expect(await parseResponse(response!)).toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    })
    expect(getPostgresPool).not.toHaveBeenCalled()
    expect(getOrderCreateStore).not.toHaveBeenCalled()
    expect(resolvePricing).not.toHaveBeenCalled()
  })

  it('rejects a quantity above the contract limit before resolving Neon stores or pricing', async () => {
    const getPostgresPool = vi.fn()
    const getOrderCreateStore = vi.fn()
    const resolvePricing = vi.fn(async () => explicitTestPricing)

    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: 'item_quantity_limit', quantity: 10_001 }] }, {
        'Idempotency-Key': 'too_many_units_01',
      }),
      'user_42',
      env,
      { getPostgresPool, getOrderCreateStore, resolvePricing },
    )

    expect(response?.status).toBe(400)
    expect(await parseResponse(response!)).toMatchObject({
      error: { code: 'VALIDATION_FAILED' },
    })
    expect(getPostgresPool).not.toHaveBeenCalled()
    expect(getOrderCreateStore).not.toHaveBeenCalled()
    expect(resolvePricing).not.toHaveBeenCalled()
  })

  it('creates a gift from the immutable finance order snapshot and returns the one-time claim token', async () => {
    const planSnapshot = {
      planId: 'plan_' + 'a'.repeat(64), planVersion: 1, creatorId: 'creator_01',
      sellerRole: 'CREATOR', sellerId: 'creator_01', name: 'Supporter', tier: 'supporter',
      billingInterval: 'MONTHLY', trialPeriodDays: 0, priceMinor: 1200, priceMode: 'FIXED',
      offerKind: 'STANDARD', foundingCapacity: null, currency: 'USD', benefits: [],
    }
    let capturedPricing: AuthoritativelyPricedOrder | undefined
    const financePool = {
      query: vi.fn(async () => ({ rows: [{
        item_ref: planSnapshot.planId, item_version: '1', item_type: 'MEMBERSHIP_PLAN',
        quantity: '1', item_snapshot_json: JSON.stringify({ ...planSnapshot, membershipGift: { version: 1 } }),
      }] })),
      connect: vi.fn(),
    } as unknown as W07WebhookPostgresPool
    const giftClient = {
      query: vi.fn(async (sql: string) => ({ rows: sql.includes('INSERT INTO membership_gifts') ? [{ gift_id: 'gift_1' }] : [] })),
      release: vi.fn(),
    }
    const membershipPool = {
      connect: vi.fn(async () => giftClient),
      query: vi.fn(async () => ({ rows: [] })),
    } as unknown as W07WebhookPostgresPool
    const createOrder = (async (...args: Parameters<typeof createCommerceOrder>) => {
      capturedPricing = await args[4](args[3])
      return createResult
    }) as typeof createCommerceOrder
    const response = await handleCommerceOrderRequest(
      postRequest({ items: [{ itemRef: planSnapshot.planId, quantity: 1 }], gift: true }, {
        'Idempotency-Key': 'gift_checkout_01',
      }),
      'user_42',
      { ...env, MEMBERSHIP_GIFT_ENABLED: 'true' },
      {
        getPostgresPool: () => financePool,
        getMembershipPool: () => membershipPool,
        getOrderCreateStore: () => orderCreateStore(),
        createOrder,
        issueInvoice: async () => ({} as Awaited<ReturnType<typeof issueInvoiceForOrderPostgres>>),
        resolveMarketAdmission: async () => explicitMarketAdmission,
        resolvePricing: async () => ({ ...explicitTestPricing, items: [{
          ...explicitTestPricing.items[0]!, itemSnapshotJson: JSON.stringify(planSnapshot),
        }] }),
      },
    )
    expect(response?.status).toBe(201)
    expect(JSON.parse(capturedPricing!.items[0]!.itemSnapshotJson)).toMatchObject({ membershipGift: { version: 1 } })
    const envelope = await parseResponse(response!)
    expect(envelope.data.gift).toMatchObject({ status: 'PENDING_PAYMENT' })
    expect(envelope.data.gift.giftId).toMatch(/^gift_[a-f0-9]{64}$/)
    expect(envelope.data.gift.claimToken).toMatch(/^[a-f0-9]{64}$/)
    expect(giftClient.query).toHaveBeenCalled()
  })

  it('reads an order through the owner-scoped Neon reader and emits only the admitted DTO', async () => {
    let captured: Parameters<typeof getCommerceOrderPostgres> | undefined
    const pool = {} as W07WebhookPostgresPool
    const mockGet = (async (...args: Parameters<typeof getCommerceOrderPostgres>) => {
      captured = args
      return orderData
    }) as typeof getCommerceOrderPostgres
    const response = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders/ord_test_1'),
      'user_42',
      env,
      { getPostgresPool: () => pool, getOrder: mockGet },
    )

    expect(response?.status).toBe(200)
    expect(captured).toEqual([pool, 'user_42', 'ord_test_1'])
    const envelope = await parseResponse(response!)
    expect(envelope.data).toEqual(orderData)
    expect(JSON.stringify(envelope)).not.toContain('customer_id')
    expect(JSON.stringify(envelope)).not.toContain('item_snapshot_json')
  })

  it('fails closed when the Neon finance pool is unavailable for order reads', async () => {
    const getOrder = vi.fn(async () => orderData)
    const response = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders/ord_test_1'),
      'user_42',
      env,
      {
        getPostgresPool: () => undefined,
        getOrder: getOrder as unknown as typeof getCommerceOrderPostgres,
      },
    )

    expect(response?.status).toBe(503)
    expect(getOrder).not.toHaveBeenCalled()
  })

  it('maps owner-scoped not-found without leaking whether another user owns the Order', async () => {
    const mockGet = (async () => {
      throw new OrderPersistenceError('RESOURCE_NOT_FOUND', 404)
    }) as unknown as typeof getCommerceOrderPostgres
    const response = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders/ord_other'),
      'user_42',
      env,
      { getPostgresPool: () => ({} as W07WebhookPostgresPool), getOrder: mockGet },
    )

    expect(response?.status).toBe(404)
    expect(await parseResponse(response!)).toMatchObject({
      error: { code: 'RESOURCE_NOT_FOUND', message: 'Order not found' },
    })
  })

  it('returns not-found for methods and paths outside the admitted create/read operations', async () => {
    const badMethod = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders/ord_test_1', { method: 'DELETE' }),
      'user_42',
      env,
    )
    expect(badMethod?.status).toBe(404)

    const badShape = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders'),
      'user_42',
      env,
    )
    expect(badShape?.status).toBe(404)
  })

  it('maps unavailable database failures to a sanitized response without leaking SQL details', async () => {
    const mockGet = (async () => {
      throw new Error('relation orders does not exist; sensitive SQL')
    }) as unknown as typeof getCommerceOrderPostgres
    const response = await handleCommerceOrderRequest(
      new Request('https://luckread-w07.internal/commerce/orders/ord_test_1'),
      'user_42',
      env,
      { getPostgresPool: () => ({} as W07WebhookPostgresPool), getOrder: mockGet },
    )

    expect(response?.status).toBe(503)
    const envelope = await parseResponse(response!)
    expect(envelope).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } })
    expect(JSON.stringify(envelope)).not.toContain('relation orders')
    expect(JSON.stringify(envelope)).not.toContain('sensitive SQL')
  })
})
