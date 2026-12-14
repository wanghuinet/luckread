import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import { resolveCommerceOrderItems } from './order-item-resolution.js'

const planId = 'plan_' + 'a'.repeat(64)
const createdAt = '2026-11-18T12:00:00.000Z'
const planRow = {
  plan_id: planId,
  owner_id: 'creator_01',
  current_version: 3,
  status: 'ACTIVE',
  visibility: 'PUBLIC',
  version: 4,
  created_at: createdAt,
  updated_at: createdAt,
  name: 'Supporter',
  tier: 'supporter',
  billing_interval: 'YEARLY',
  price_minor: 4900,
  price_mode: 'FIXED',
  minimum_price_minor: null,
  suggested_price_minor: null,
  maximum_price_minor: null,
  currency: 'USD',
  benefits_json: JSON.stringify(['Member posts', 'Archive access']),
  trial_period_days: 7,
}

function poolWith(
  rows: Array<Record<string, unknown>> = [planRow],
  failure?: Error,
) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values })
    if (failure) throw failure
    return { rows, rowCount: rows.length }
  })
  return {
    pool: { query, connect: vi.fn() } as unknown as W07WebhookPostgresPool,
    query,
    calls,
  }
}

const articleOfferId = 'aof_' + 'c'.repeat(64)
const articleOfferRow = {
  offer_id: articleOfferId, content_id: 'content_article_01', creator_id: 'creator_01',
  current_version: 2, status: 'ACTIVE', offer_version: 2, content_version: '17',
  price_minor: 799, currency: 'USD', territory_codes_json: JSON.stringify(['SG', 'US']), ip_id: 'ip_01', ip_authority_snapshots_json: "[{\"territory\":\"SG\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}},{\"territory\":\"US\",\"snapshot\":{\"ip\":{\"ipId\":\"ip_01\"},\"disputeOpen\":false}}]",
  rights_decision_id: 'rld_approved_123456', rights_decision_version: 3, price_decision_ref: null,
}

describe('PAY-002 native PostgreSQL single-article offer resolution', () => {
  it('resolves the active immutable article offer into a creator-seller CONTENT order line', async () => {
    const catalog = poolWith([articleOfferRow])
    const finance = poolWith([], new Error('D1-04 finance must not be queried for ArticleOffer catalogue data'))
    const result = await resolveCommerceOrderItems(catalog.pool, finance.pool, {
      items: [{ itemRef: articleOfferId, quantity: 1 }],
    }, 'SG')
    expect(result).toMatchObject({
      currency: 'USD',
      items: [{ itemType: 'SINGLE_ARTICLE', itemRef: articleOfferId, itemVersion: '2',
        quantity: 1, unitAmountMinor: 799, currency: 'USD' }],
    })
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      offerId: articleOfferId, offerVersion: 2, contentId: 'content_article_01',
      contentVersion: '17', creatorId: 'creator_01', sellerRole: 'CREATOR',
      sellerId: 'creator_01', entitlementKey: 'content.purchase',
      sourceType: 'SINGLE_CONTENT_PURCHASE', rightsDecisionId: 'rld_approved_123456',
      rightsDecisionVersion: 3, territoryCodes: ['SG', 'US'], ipId: 'ip_01', ipAuthoritySnapshots: [{"territory":"SG","snapshot":{"ip":{"ipId":"ip_01"},"disputeOpen":false}},{"territory":"US","snapshot":{"ip":{"ipId":"ip_01"},"disputeOpen":false}}],
    })
    expect(catalog.calls).toHaveLength(1)
    expect(catalog.calls[0]!.sql).toContain("o.status='ACTIVE'")
    expect(catalog.calls[0]!.sql).toContain('v.offer_version=o.current_version')
    expect(catalog.calls[0]!.values).toEqual([articleOfferId])
    expect(finance.calls).toHaveLength(0)
  })

  it('fails closed when the buyer market is outside the immutable article offer territory', async () => {
    const catalog = poolWith([articleOfferRow])
    const finance = poolWith([], new Error('D1-04 finance must not be queried for ArticleOffer catalogue data'))
    await expect(resolveCommerceOrderItems(catalog.pool, finance.pool, {
      items: [{ itemRef: articleOfferId, quantity: 1 }],
    }, 'JP')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
    expect(catalog.calls).toHaveLength(1)
    expect(finance.calls).toHaveLength(0)
  })

  it('fails closed when an active article offer lacks its exact approved rights decision', async () => {
    const catalog = poolWith([{ ...articleOfferRow, rights_decision_id: null, rights_decision_version: null }])
    const finance = poolWith([], new Error('D1-04 finance must not be queried for ArticleOffer catalogue data'))
    await expect(resolveCommerceOrderItems(catalog.pool, finance.pool, {
      items: [{ itemRef: articleOfferId, quantity: 1 }],
    }, 'SG')).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
    expect(catalog.calls).toHaveLength(1)
    expect(finance.calls).toHaveLength(0)
  })

  it('rejects multi-quantity article purchases before reading the offer', async () => {
    const catalog = poolWith([articleOfferRow])
    const finance = poolWith([], new Error('D1-04 finance must not be queried for ArticleOffer catalogue data'))
    await expect(resolveCommerceOrderItems(catalog.pool, finance.pool, {
      items: [{ itemRef: articleOfferId, quantity: 2 }],
    }, 'SG')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(catalog.calls).toHaveLength(0)
    expect(finance.calls).toHaveLength(0)
  })
})

describe('PAY-002 native PostgreSQL membership offer resolution', () => {
  it('builds the OrderLine price and immutable offer snapshot from the current public Neon plan version', async () => {
    const f = poolWith()

    const result = await resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1 }],
    })

    expect(result.currency).toBe('USD')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      itemType: 'MEMBERSHIP_PLAN',
      itemRef: planId,
      itemVersion: '3',
      quantity: 1,
      unitAmountMinor: 4900,
      currency: 'USD',
    })
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toEqual({
      planId,
      planVersion: 3,
      creatorId: 'creator_01',
      sellerRole: 'CREATOR',
      sellerId: 'creator_01',
      name: 'Supporter',
      tier: 'supporter',
      trialPeriodDays: 7,
      billingInterval: 'YEARLY',
      priceMinor: 4900,
      priceMode: 'FIXED',
      offerKind: 'STANDARD',
      foundingCapacity: null,
      currency: 'USD',
      benefits: ['Member posts', 'Archive access'],
    })
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0]?.sql).toContain('p.plan_id = ANY($1::text[])')
    expect(f.calls[0]?.sql).toContain('v.plan_version = p.current_version')
    expect(f.calls[0]?.sql).toContain("p.owner_type = 'CREATOR'")
    expect(f.calls[0]?.sql).toContain("p.status = 'ACTIVE'")
    expect(f.calls[0]?.sql).toContain("p.visibility = 'PUBLIC'")
    expect(f.calls[0]?.values).toEqual([[planId]])
  })

  it('resolves a flexible selected amount within the immutable plan-version range', async () => {
    const f = poolWith([{
      ...planRow,
      price_minor: null,
      price_mode: 'FLEXIBLE',
      minimum_price_minor: 1500,
      suggested_price_minor: 2500,
      maximum_price_minor: 5000,
    }])

    const result = await resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1, selectedAmountMinor: 3200 }],
    })

    expect(result.items[0]).toMatchObject({ unitAmountMinor: 3200, itemVersion: '3' })
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      planId,
      planVersion: 3,
      creatorId: 'creator_01',
      sellerRole: 'CREATOR',
      sellerId: 'creator_01',
      priceMinor: null,
      priceMode: 'FLEXIBLE',
      minimumPriceMinor: 1500,
      suggestedPriceMinor: 2500,
      maximumPriceMinor: 5000,
      selectedAmountMinor: 3200,
      currency: 'USD',
    })
  })

  it('snapshots selected flexible amount and immutable capacity for a founding offer', async () => {
    const f = poolWith([{
      ...planRow,
      price_minor: null,
      price_mode: 'FLEXIBLE',
      minimum_price_minor: 1500,
      suggested_price_minor: 2500,
      maximum_price_minor: 5000,
      offer_kind: 'FOUNDING',
      founding_capacity: 25,
    }])
    const result = await resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1, selectedAmountMinor: 3200 }],
    })
    expect(result.items[0]?.unitAmountMinor).toBe(3200)
    expect(JSON.parse(result.items[0]!.itemSnapshotJson)).toMatchObject({
      priceMode: 'FLEXIBLE',
      minimumPriceMinor: 1500,
      suggestedPriceMinor: 2500,
      maximumPriceMinor: 5000,
      selectedAmountMinor: 3200,
      offerKind: 'FOUNDING',
      foundingCapacity: 25,
      sellerRole: 'CREATOR',
      sellerId: 'creator_01',
    })
  })

  it('rejects flexible amounts outside the versioned range and requires a buyer selection', async () => {
    for (const selectedAmountMinor of [undefined, 1499, 5001]) {
      const f = poolWith([{
        ...planRow,
        price_minor: null,
        price_mode: 'FLEXIBLE',
        minimum_price_minor: 1500,
        suggested_price_minor: 2500,
        maximum_price_minor: 5000,
      }])
      const item = { itemRef: planId, quantity: 1, ...(selectedAmountMinor === undefined ? {} : { selectedAmountMinor }) }
      await expect(resolveCommerceOrderItems(f.pool, f.pool, { items: [item] }))
        .rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    }
  })

  it('does not resolve a private, draft, retired or missing-current-version offer', async () => {
    const f = poolWith([])

    await expect(resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 })
  })

  it('maps native database failures to a sanitized service error', async () => {
    const f = poolWith([], new Error('private Neon connection details'))

    await expect(resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1 }],
    })).rejects.toBeInstanceOf(SubscriptionRuntimeError)
    await expect(resolveCommerceOrderItems(f.pool, f.pool, {
      items: [{ itemRef: planId, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
  })
})
