import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const mocks = vi.hoisted(() => ({ transition: vi.fn() }))
vi.mock('./entitlement-grant-postgres.js', () => ({ transitionEntitlementGrant: mocks.transition }))
import { enforceCurrentSingleArticleRightsForAccess } from './single-article-rights-access.js'

const offerId = 'aof_' + 'a'.repeat(64)
const snapshot = {
  offerId, offerVersion: 2, contentId: 'content_01', contentVersion: '7',
  creatorId: 'creator_01', sellerRole: 'CREATOR', sellerId: 'creator_01',
  sourceType: 'SINGLE_CONTENT_PURCHASE', entitlementKey: 'content.purchase',
  rightsDecisionId: 'rld_approved_123456', rightsDecisionVersion: 3,
  territoryCodes: ['SG', 'US'],
  luckreadMarketAdmission: { marketCode: 'US', productType: 'PAID_ARTICLE', buyerMarketResolution: {
    marketCode: 'US', evidenceType: 'EDGE_GEOLOCATION', evidenceStatus: 'SERVER_RESOLVED', resolvedAt: '2026-12-04T10:00:00.000Z',
  } },
}
const grant = {
  grant_id: 'grant_' + 'b'.repeat(64),
  source_id: 'commerce-order:ord_' + 'c'.repeat(24) + ':line:oli_' + 'd'.repeat(24),
  version: 2, status: 'ACTIVE', owner_id: 'creator_01', source_type: 'SINGLE_CONTENT_PURCHASE',
}
const makePool = (handler: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>) =>
  ({ query: vi.fn(handler), connect: vi.fn() }) as unknown as W07WebhookPostgresPool
const input = (membershipPool: W07WebhookPostgresPool, financePool: W07WebhookPostgresPool, verified: boolean, paramsBuyerMarketCode = 'US') => ({
  membershipPool, financePool,
  w06: { fetch: vi.fn(async (input: RequestInfo | URL) => {
    const request = input instanceof Request ? input : new Request(input)
    const body = await request.json() as Record<string, unknown>
    expect(body).toMatchObject({
      workRef: 'content_01', contentVersion: 7, licensorRef: 'creator_01', territoryCode: paramsBuyerMarketCode,
    })
    return Response.json({ data: {
      verified, decisionId: 'rld_approved_123456', requestVersion: 3,
      workRef: 'content_01', contentVersion: 7, licensorRef: 'creator_01',
      useCase: 'SINGLE_ARTICLE_SALE', territoryCode: paramsBuyerMarketCode,
    } })
  }) } as { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> },
  beneficiaryId: 'buyer_01', contentId: 'content_01', creatorId: 'creator_01', buyerMarketCode: paramsBuyerMarketCode,
  correlationId: 'corr_01', requestId: 'req_01', now: '2026-12-04T10:00:00.000Z',
})

describe('W07 current W06 rights enforcement for single-article content access', () => {
  beforeEach(() => mocks.transition.mockReset())

  it('preserves an independent complimentary grant without requiring W06 or a buyer market', async () => {
    const complimentary = { ...grant, source_type: 'ADMIN_COMPLIMENTARY', source_id: 'complimentary_01' }
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [complimentary] } : { rows: [] })
    const finance = makePool(async () => { throw new Error('finance lookup is not required for complimentary access') })
    const params = { ...input(membership, finance, true, ''), w06: undefined }
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(true)
    expect(params.w06).toBeUndefined()
    expect(finance.query).not.toHaveBeenCalled()
  })

  it('allows access only when the exact stored W06 decision remains current', async () => {
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(snapshot) }] } : { rows: [] })
    const params = input(membership, finance, true)
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(true)
    expect(params.w06.fetch).toHaveBeenCalledOnce();
    expect(membership.query).toHaveBeenCalledWith(
      expect.stringContaining('expires_at > $4'),
      ['buyer_01', 'creator_01', 'content_01', '2026-12-04T10:00:00.000Z'],
    )
    expect(mocks.transition).not.toHaveBeenCalled()
  })

  it('accepts a country-wide rights grant for a buyer sub-market but verifies the exact buyer market', async () => {
    const countrySnapshot = {
      ...snapshot,
      territoryCodes: ['US'],
      luckreadMarketAdmission: {
        ...snapshot.luckreadMarketAdmission,
        marketCode: 'US',
      },
    }
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(countrySnapshot) }] } : { rows: [] })
    const params = input(membership, finance, true, 'US-CA')
    params.w06.fetch = vi.fn(async request => {
      const req = request instanceof Request ? request : new Request(request)
      const body = await req.json() as Record<string, unknown>
      expect(body.territoryCode).toBe('US-CA')
      return Response.json({ data: {
        verified: true, decisionId: 'rld_approved_123456', requestVersion: 3,
        workRef: 'content_01', contentVersion: 7, licensorRef: 'creator_01',
        useCase: 'SINGLE_ARTICLE_SALE', territoryCode: 'US-CA',
      } })
    })
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(true)
  })

  it('denies access outside the purchased territory without revoking the still-valid purchase grant', async () => {
    const restrictedSnapshot = {
      ...snapshot,
      territoryCodes: ['SG'],
      luckreadMarketAdmission: {
        ...snapshot.luckreadMarketAdmission,
        marketCode: 'SG',
        buyerMarketResolution: { ...snapshot.luckreadMarketAdmission.buyerMarketResolution, marketCode: 'SG' },
      },
    }
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(restrictedSnapshot) }] } : { rows: [] })
    const params = input(membership, finance, true, 'US')
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(false)
    expect(params.w06.fetch).not.toHaveBeenCalled()
    expect(mocks.transition).not.toHaveBeenCalled()
  })

  it('revokes the exact W07 source grant when W06 rights are no longer valid', async () => {
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(snapshot) }] } : { rows: [] })
    const params = input(membership, finance, false)
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(false)
    expect(mocks.transition).toHaveBeenCalledWith(membership, expect.objectContaining({
      grantId: grant.grant_id, expectedVersion: 2, status: 'REVOKED',
      reason: 'W06_RIGHTS_DECISION_NO_LONGER_CURRENT:rld_approved_123456:3',
      actorId: null, correlationId: 'corr_01',
    }))
  })

  it('fails closed when W06 is unavailable and does not revoke a grant on transport failure', async () => {
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(snapshot) }] } : { rows: [] })
    const params = input(membership, finance, true)
    params.w06.fetch = vi.fn(async () => { throw new Error('unavailable') })
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })
    expect(mocks.transition).not.toHaveBeenCalled()
  })

  it('rejects article snapshots that substitute a buyer declaration for trusted edge market evidence', async () => {
    const declarationOnlySnapshot = {
      ...snapshot,
      luckreadMarketAdmission: {
        marketCode: 'US', productType: 'PAID_ARTICLE',
        buyerMarketDeclaration: {
          marketCode: 'US', evidenceType: 'BUYER_DECLARATION',
          evidenceStatus: 'DECLARED_UNVERIFIED', resolvedAt: '2026-12-04T10:00:00.000Z',
        },
      },
    }
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify(declarationOnlySnapshot) }] } : { rows: [] })
    const params = input(membership, finance, true)
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(false)
    expect(params.w06.fetch).not.toHaveBeenCalled()
    expect(mocks.transition).not.toHaveBeenCalled()
  })

  it('fails closed for an order-line snapshot that no longer matches the requested content', async () => {
    const membership = makePool(async sql => sql.includes('FROM membership_entitlement_grants') ? { rows: [grant] } : { rows: [] })
    const finance = makePool(async sql => sql.includes('FROM order_lines') ? { rows: [{ item_snapshot_json: JSON.stringify({ ...snapshot, contentId: 'other_content' }) }] } : { rows: [] })
    const params = input(membership, finance, true)
    await expect(enforceCurrentSingleArticleRightsForAccess(params)).resolves.toBe(false)
    expect(params.w06.fetch).not.toHaveBeenCalled()
    expect(mocks.transition).not.toHaveBeenCalled()
  })
})
