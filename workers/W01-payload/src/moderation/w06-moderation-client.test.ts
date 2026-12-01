import { afterEach, describe, expect, it, vi } from 'vitest'

const cloudflareMocks = vi.hoisted(() => ({ getCloudflareContext: vi.fn() }))
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: cloudflareMocks.getCloudflareContext }))

import { getCloudflareContext } from '@opennextjs/cloudflare'
import { callW06Moderation, type W06ModerationPermissionContext } from './w06-moderation-client.js'

const contextMock = vi.mocked(getCloudflareContext)
afterEach(() => vi.clearAllMocks())

describe('W01-to-W06 moderation authorization context', () => {
  it('forwards only the server-derived CASL proof and ignores caller-supplied authz headers', async () => {
    let forwarded: Request | null = null
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      forwarded = input instanceof Request ? input : new Request(input)
      return Response.json({ data: { ok: true } }, { status: 200 })
    })
    contextMock.mockResolvedValue({ env: { W06_MODERATION: { fetch } } } as never)
    const permissionContext: W06ModerationPermissionContext = {
      decision: 'ALLOW', permission: 'moderation.queue.read', resourceType: 'ModerationQueue',
      policyVersion: 'casl-l0-l8-v1', subjectId: 'reviewer_1', layer: 'L6',
    }
    const response = await callW06Moderation({
      request: new Request('https://www.luckread.com/api/v1/admin/moderation/queue', {
        headers: { Cookie: 'better-auth.session_token=browser', 'X-LuckRead-Authz-Decision': 'ALLOW', 'X-LuckRead-Authz-Permission': 'moderation.decide' },
      }),
      pathname: '/admin/moderation/queue', method: 'GET',
      principal: { userId: 'reviewer_1', layer: 'L6' } as never, permissionContext,
    })
    expect(response.status).toBe(200)
    expect(forwarded).not.toBeNull()
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Decision')).toBe('ALLOW')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Permission')).toBe('moderation.queue.read')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Resource-Type')).toBe('ModerationQueue')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Policy-Version')).toBe('casl-l0-l8-v1')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Subject-Id')).toBe('reviewer_1')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Layer')).toBe('L6')
  })

  it('forwards the jurisdiction-policy reviewer permission and platform scope from W08', async () => {
    let forwarded: Request | null = null
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      forwarded = input instanceof Request ? input : new Request(input)
      return Response.json({ data: [] }, { status: 200 })
    })
    contextMock.mockResolvedValue({ env: { W06_MODERATION: { fetch } } } as never)
    const permissionContext: W06ModerationPermissionContext = {
      decision: 'ALLOW', permission: 'jurisdiction.policy.review', resourceType: 'JurisdictionPolicyReview',
      policyVersion: 'casl-l0-l8-v1', subjectId: 'policy_admin', layer: 'L7', reviewerScope: 'platform',
    }
    await callW06Moderation({
      request: new Request('https://www.luckread.com/api/v1/admin/moderation/jurisdiction-policy/reviews', {
        headers: { Cookie: 'better-auth.session_token=browser' },
      }),
      pathname: '/admin/jurisdiction-policy/reviews', method: 'GET',
      principal: { userId: 'policy_admin', layer: 'L7' } as never, permissionContext,
    })
    expect(forwarded).not.toBeNull()
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Permission')).toBe('jurisdiction.policy.review')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Resource-Type')).toBe('JurisdictionPolicyReview')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Resource-Scope')).toBe('platform')
  })

  it('forwards platform reviewer scope only from the verified permission context', async () => {
    let forwarded: Request | null = null
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      forwarded = input instanceof Request ? input : new Request(input)
      return Response.json({ data: { ok: true } }, { status: 201 })
    })
    contextMock.mockResolvedValue({ env: { W06_MODERATION: { fetch } } } as never)
    const permissionContext: W06ModerationPermissionContext = {
      decision: 'ALLOW', permission: 'merchant.market.review', resourceType: 'MerchantMarketReview',
      policyVersion: 'casl-l0-l8-v1', subjectId: 'admin_1', layer: 'L7', reviewerScope: 'platform',
    }
    await callW06Moderation({
      request: new Request('https://www.luckread.com/api/v1/admin/merchant-market/reviews/mmr_1/decision', {
        method: 'POST', headers: { 'Idempotency-Key': 'market-review-1', 'If-Match': '"1"' },
      }),
      pathname: '/admin/merchant-market/reviews/mmr_1/decision', method: 'POST',
      principal: { userId: 'admin_1', layer: 'L7' } as never,
      body: { outcome: 'APPROVED', expectedVersion: 1, reasonCode: 'MARKET_VERIFIED', evidenceRefs: [] },
      permissionContext,
    })
    expect(forwarded).not.toBeNull()
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Permission')).toBe('merchant.market.review')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Resource-Type')).toBe('MerchantMarketReview')
    expect((forwarded as Request).headers.get('X-LuckRead-Authz-Resource-Scope')).toBe('platform')
    expect((forwarded as Request).headers.get('Idempotency-Key')).toBe('market-review-1')
    expect((forwarded as Request).headers.get('If-Match')).toBe('"1"')
  })
})
