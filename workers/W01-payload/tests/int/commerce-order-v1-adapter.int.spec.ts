import { describe, expect, it } from 'vitest'
import { readBoundedOrderBody, validateBuyerMarketCode } from '../../src/commerce/w07-commerce-client.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
const apiInventory = JSON.parse(read('../../contracts/api/api-inventory.v1.json'))
const w07Binding = JSON.parse(read('../../contracts/transport/W01-W07-membership-commerce-http-binding.v1.json'))
const w06Binding = JSON.parse(read('../../contracts/transport/W01-W06-moderation-http-binding.v1.json'))
const providerCapabilityBinding = JSON.parse(read('../../contracts/transport/W07-W06-provider-capability-review-http-binding.v1.json'))
const moderationRoute = read('src/app/api/v1/admin/moderation/[[...path]]/route.ts')
const groupWorkspaceRoute = read('src/app/api/v1/group-workspaces/[[...segments]]/route.ts')
const createRoute = read('src/app/api/v1/commerce/orders/route.ts')
const eligibilityRoute = read('src/app/api/v1/commerce/market-eligibility/route.ts')
const getRoute = read('src/app/api/v1/commerce/orders/[orderId]/route.ts')
const client = read('src/commerce/w07-commerce-client.ts')
const subscriptionClient = read('src/subscription/w07-subscription-client.ts')
const w06Client = read('src/moderation/w06-moderation-client.ts')
const w06Runtime = read('../W06-governance/src/index.ts')
const w07OrderRuntime = read('../W07-subscription-commerce/src/order-http-runtime.ts')
const w07Index = read('../W07-subscription-commerce/src/index.ts')
const commerceOpenApiSync = read('../../scripts/sync-rc-openapi.mjs')
const commerceOperationPolicy = JSON.parse(read('../../contracts/api/commerce-operation-policy.v1.json'))
const globalJurisdictionCatalog = JSON.parse(read('../../contracts/market/global-jurisdiction-catalog.v1.json'))
const w07MarketAdmission = read('../W07-subscription-commerce/src/merchant-market-admission-postgres.ts')
const orderPersistence = read('../W07-subscription-commerce/src/order-persistence.ts')
const wrangler = read('wrangler.jsonc')

describe('v1 commerce order adapter', () => {
  it('accepts canonical ISO country codes with an optional market region suffix only', () => {
    expect(validateBuyerMarketCode('SG')).toBe('SG')
    expect(validateBuyerMarketCode('US-CA')).toBe('US-CA')
    expect(validateBuyerMarketCode('sg')).toBeNull()
    expect(validateBuyerMarketCode('ZZ')).toBeNull()
    expect(validateBuyerMarketCode('XK')).toBeNull()
    expect(validateBuyerMarketCode('AQ')).toBe('AQ')
    for (const jurisdiction of globalJurisdictionCatalog.jurisdictions) {
      expect(validateBuyerMarketCode(jurisdiction.marketCode)).toBe(jurisdiction.marketCode)
    }
    expect(validateBuyerMarketCode('US-')).toBeNull()
  })

  it('accepts a valid decimal Content-Length for a bounded JSON order request', async () => {
    const body = JSON.stringify({ items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] })
    const request = new Request('https://luckread.example/api/v1/commerce/orders', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(new TextEncoder().encode(body).byteLength),
      },
      body,
    })

    const parsed = await readBoundedOrderBody(request)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) expect(parsed.value).toEqual(JSON.parse(body))
  })

  it('rejects malformed or over-limit declared Content-Length before parsing the body', async () => {
    const makeRequest = (contentLength: string) => new Request('https://luckread.example/api/v1/commerce/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': contentLength },
      body: JSON.stringify({ items: [] }),
    })

    const malformed = await readBoundedOrderBody(makeRequest('12x'))
    expect(malformed.ok).toBe(false)
    if (malformed.ok === false) expect(malformed.response.status).toBe(400)

    const oversized = await readBoundedOrderBody(makeRequest('16385'))
    expect(oversized.ok).toBe(false)
    if (oversized.ok === false) expect(oversized.response.status).toBe(400)
  })

  it('authorizes order creation using the W02-backed W08 CASL decision before calling W07', () => {
    expect(createRoute).toContain("authorizeOrderPermission(request, principal, 'order.create')")
    expect(client).toContain("resourceType: 'Order'")
    expect(client).toContain("resourceAttributes: { ownerId: principal.userId }")
    expect(client).toContain("callW08Creator(permissionRequest, '/internal/authz/check-permission', 'POST')")
    expect(createRoute).toContain("pathname: '/commerce/orders'")
    expect(createRoute).toContain("method: 'POST'")
    expect(createRoute.indexOf("const denied = await authorizeOrderPermission(request, principal, 'order.create')")).toBeLessThan(createRoute.indexOf('const w07Response = await callW07Subscription'))
  })

  it('authorizes Group Workspace seat purchases through the exact W08 CASL scope before W07 checkout', () => {
    expect(createRoute).toContain('authorizeGroupWorkspacePurchase(request, groupItems[0]!.groupWorkspaceId as string)')
    expect(client).toContain("return authorizeGroupWorkspacePermission(request, groupWorkspaceId, 'organization.member.manage')")
    expect(client).toContain("resourceType: 'Organization'")
    expect(client).toContain('resourceAttributes: { id: groupWorkspaceId }')
    expect(client).toContain("callW08Creator(permissionRequest, '/internal/authz/check-permission', 'POST')")
    expect(client).toContain('return data.decision')
    expect(client).toContain('const decision = permissionDecision(value)')
    expect(createRoute.indexOf('if (!buyerMarketCode || !Array.isArray(checkoutInput.items))')).toBeLessThan(createRoute.indexOf('const groupItems = checkoutInput.items.filter'))
    expect(createRoute.indexOf('const groupAuthorization = await authorizeGroupWorkspacePurchase')).toBeLessThan(createRoute.indexOf('const w07Response = await callW07Subscription'))
    expect(createRoute).toContain('checkoutInput.items.length !== 1')
    expect(createRoute).toContain('checkoutInput.couponCode !== undefined || checkoutInput.gift === true')
  })

  it('assigns and reclaims paid Group Workspace seats only after W08 exact-scope membership authorization', () => {
    expect(groupWorkspaceRoute).toContain("parts[3] === 'seat' && method === 'POST'")
    expect(groupWorkspaceRoute).toContain("authorizeGroupWorkspacePermission(request, organizationId!, 'organization.member.manage')")
    expect(groupWorkspaceRoute).toContain("authorizeGroupWorkspacePermission(request, organizationId!, 'organization.role.manage')")
    expect(groupWorkspaceRoute).toContain("status === 'ACTIVE'")
    expect(groupWorkspaceRoute).toContain("sourceMember.version !== expectedVersion")
    expect(groupWorkspaceRoute).toContain("pathname: '/internal/group-seat-pools/w01/assign'")
    expect(groupWorkspaceRoute).toContain("pathname: '/internal/group-seat-pools/w01/reclaim'")
    expect(groupWorkspaceRoute.indexOf("const reclaimed = await callW07SeatMutation")).toBeLessThan(groupWorkspaceRoute.indexOf("const removed = await callW08Creator"))
    expect(groupWorkspaceRoute).toContain('const finalReclaim = await callW07SeatMutation')
    expect(groupWorkspaceRoute).toContain('const confirmedMembers = await readWorkspaceMembers')
    expect(client).toContain("action: 'organization.member.manage'")
    expect(groupWorkspaceRoute).toContain("'organization.role.manage'")
    expect(w07Index).toContain("'/internal/group-seat-pools/w01/assign'")
    expect(w07Index).toContain("'/internal/group-seat-pools/w01/reclaim'")
    expect(w07Index).toContain("requireTransport(request, 'W01')")
    expect(w07Index).toContain("PAID_GROUP_SEAT_ASSIGNMENT_ENABLED !== 'true'")
    expect(w07Index).toContain('assignPaidGroupSeat(pool,')
    expect(w07Index).toContain('reclaimPaidGroupSeat(pool,')
    expect(groupWorkspaceRoute).toContain("parts[4] === 'transfer'")
    expect(groupWorkspaceRoute).toContain("pathname: '/internal/group-seat-pools/w01/transfer'")
    expect(groupWorkspaceRoute).toContain('replayOnly: true')
    expect(groupWorkspaceRoute).toContain('toBeneficiaryUserId: targetMember.subjectId')
    expect(w07Index).toContain("'/internal/group-seat-pools/w01/transfer'")
    expect(w07Index).toContain('transferPaidGroupSeat(pool,')
    expect(w06Client).toContain("'MEMBER_SEAT_TRANSFER'")
    expect(w06Runtime).toContain("MEMBER_SEAT_TRANSFER: 'organization.member.seat_transfer_requested'")
    expect(w07Binding.operations.some((operation: { operationId: string }) => operation.operationId === 'transferPaidGroupWorkspaceSeat')).toBe(true)
    expect(w06Client).toContain("'MEMBER_SEAT_ASSIGN'")
    expect(w06Runtime).toContain("MEMBER_SEAT_ASSIGN: 'organization.member.seat_assign_requested'")
  })

  it('bounds order requests and rejects missing or malformed idempotency keys before forwarding', () => {
    expect(client).toContain('const maxBytes = 16_384')
    expect(client).toContain("application\\/json")
    expect(client).toContain('request.body.getReader()')
    expect(createRoute).toContain("validateOrderIdempotencyKey(request.headers.get('Idempotency-Key'))")
    expect(client).toContain('key.length > 256')
    expect(client).toContain('Idempotency-Key is required')
  })

  it('reads only the authenticated customer order through W07 owner-scoped persistence', () => {
    expect(getRoute).toContain("authorizeOrderPermission(request, principal, 'order.read')")
    expect(getRoute).toContain("pathname: '/commerce/orders/' + encodeURIComponent(orderId)")
    expect(w07OrderRuntime).not.toContain('getW07SelectedD104Database')
    expect(w07OrderRuntime).not.toContain('D1Database')
    expect(w07OrderRuntime).toContain('getW07OrderCreatePersistenceStore')
    expect(w07OrderRuntime).toContain('getW07PaymentWebhookPostgresPool')
    expect(w07OrderRuntime).toContain('getCommerceOrderPostgres')
    expect(orderPersistence).toContain('store.readIdempotencyRow(customerId, key)')
    expect(orderPersistence).toContain('store.persistNewOrder(transactionInput)')
    expect(orderPersistence).not.toContain('D1Database')
    expect(orderPersistence).not.toContain('db.prepare(')
    expect(w07OrderRuntime).toContain('await createOrder(')
    expect(w07OrderRuntime).toContain('orderCreateStore,')
    expect(w07OrderRuntime).toContain('getOrder(pool, customerId, route.orderId)')
    expect(getRoute).toContain("method: 'GET'")
  })

  it('validates all order totals and line equations before creating the W06 audit fact', () => {
    expect(client).toContain('validateCreatedCommerceOrderEnvelope')
    expect(client).toContain('expectedSubtotal')
    expect(client).toContain('expectedTotal')
    expect(client).toContain('subtotal !== order.subtotalMinor')
    expect(client).toContain('order.discountMinor > order.subtotalMinor')
    expect(createRoute.indexOf('const order = validateCreatedCommerceOrderEnvelope')).toBeLessThan(createRoute.lastIndexOf('callW06CommerceOrderAudit({'))
  })

  it('never returns a successful order response until W06 confirms the durable immutable audit', () => {
    expect(createRoute).toContain('callW06CommerceOrderAudit')
    expect(createRoute).toContain("action?: unknown }).action !== 'commerce.order.created'")
    expect(createRoute).toContain("targetType?: unknown }).targetType !== 'Order'")
    expect(createRoute).toContain('Order audit was not durably confirmed')
    expect(createRoute.indexOf('const w07Response = await callW07Subscription')).toBeLessThan(createRoute.lastIndexOf('callW06CommerceOrderAudit({'))
    expect(createRoute.lastIndexOf('callW06CommerceOrderAudit({')).toBeLessThan(createRoute.lastIndexOf('return w07Response'))
    expect(w06Client).toContain("'/internal/audit-events/commerce-order-created'")
    expect(w06Runtime).toContain("action: 'commerce.order.created'")
    expect(w06Runtime).toContain('persistImmutableAuditEvent(env, event)')
    expect(w06Runtime).toContain('AUDIT_EVENT_CONFLICT')
    expect(w06Runtime).toContain('AUDIT_EVENT_PERSISTENCE_FAILED')
  })

  it('does not trust browser-supplied market headers and requires W07 active market admission', () => {
    const orderOperation = w07Binding.operations.find((x: { operationId: string }) => x.operationId === 'createCommerceOrder')
    expect(orderOperation.trustedServerContext.header).toBe('X-LuckRead-Resolved-Buyer-Market')
    expect(orderOperation.trustedServerContext.missingOrUnverified).toContain('503')
    expect(client).not.toContain('X-LuckRead-Resolved-Buyer-Market')
    expect(createRoute).not.toContain('X-LuckRead-Resolved-Buyer-Market')
    expect(subscriptionClient).toContain("headers.set('X-LuckRead-Resolved-Buyer-Market', marketCode)")
    expect(subscriptionClient).toContain('input.resolvedBuyerMarketCode !== undefined')
    expect(createRoute).toContain('validateBuyerMarketCode(checkoutInput.buyerMarketCode)')
    expect(createRoute).toContain("body: { items: checkoutInput.items, ...(typeof checkoutInput.couponCode === 'string' ? { couponCode: checkoutInput.couponCode } : {}), ...(checkoutInput.gift === true ? { gift: true } : {}) }")
    expect(createRoute).toContain("checkoutInput.gift !== true")
    expect(createRoute).toContain("checkoutInput.gift === true && checkoutInput.couponCode !== undefined")
    expect(createRoute).toContain("!/^LR[A-F0-9]{48}$/.test(checkoutInput.couponCode)")
    expect(createRoute).toContain('containsSingleArticleOffer')
    expect(createRoute).toContain('GIFT_ORDER_RESPONSE_INVALID')
    expect(createRoute).toContain('/^gift_[a-f0-9]{64}$/')
    expect(createRoute).toContain('resolveTrustedBuyerMarketCode')
    expect(w07Index).toContain("request.headers.get('X-LuckRead-Resolved-Buyer-Market')")
    expect(w07Index).toContain('resolveActiveCreatorMarketAdmission')
    expect(w07Index).toContain('const financePool = getW07PaymentWebhookPostgresPool(runtimeEnv)')
    expect(w07Index).toContain('resolveActiveCreatorMarketAdmission(\n            financePool,')
    expect(w07Index).toContain('const membershipPool = getW07MembershipPostgresPool(runtimeEnv)')
    expect(w07MarketAdmission).toContain('ORDER BY creator_id, market_code, declaration_version DESC, version DESC')
    expect(w07MarketAdmission).toContain("p.tax_collection_role IN")
    expect(w07MarketAdmission).toContain("c.status = 'ACTIVE'")
  })

  it('requires W06-approved market-scoped tax and PSP capability decisions before policy and order admission', () => {
    expect(w07Index).toContain('/internal/provider-capability/reviews/submit')
    expect(w07Index).toContain('/internal/provider-capability-reviews/verify-approved-decision')
    expect(w07Index).toContain('source.capabilityType')
    expect(w07MarketAdmission).toContain('parseProviderCapabilityDecisionRefs')
    expect(w07MarketAdmission).toContain('verifyProviderCapabilityDecision')
    expect(w07MarketAdmission).toContain('row.tax_calculation_provider_ref')
    expect(w07MarketAdmission).toContain('row.psp_route_ref')
    expect(w07OrderRuntime).toContain('providerCapabilityDecisionRefs: admission.providerCapabilityDecisionRefs')
    expect(moderationRoute).toContain('/internal/provider-capability/reviews/submit')
    expect(moderationRoute).toContain('provider-capability')
    expect(w06Runtime).toContain('/internal/provider-capability-reviews/verify-approved-decision')
    expect(w06Runtime).toContain('createPostgresProviderCapabilityReviewStore')
    expect(w06Binding.operations.map((x: {operationId:string})=>x.operationId)).toContain('listProviderCapabilityReviews')
    expect(w06Binding.operations.map((x: {operationId:string})=>x.operationId)).toContain('decideProviderCapabilityReview')
    expect(w07Binding.operations.map((x: {operationId:string})=>x.operationId)).toContain('submitProviderCapabilityReview')
    expect(providerCapabilityBinding.orderAdmission.failureModes).toContain('expired decision')
    expect(providerCapabilityBinding.orderAdmission.failureModes).toContain('revoked decision')
    expect(providerCapabilityBinding.safety.remoteNeonDdlExecuted).toBe(false)
  })

  it('keeps paid order creation fail-closed until trusted buyer market and authoritative pricing/tax are admitted', () => {
    expect(w07OrderRuntime).toContain('if (!dependencies.resolveMarketAdmission)')
    expect(w07OrderRuntime).toContain('await dependencies.resolveMarketAdmission(validatedRequest)')
    expect(w07OrderRuntime).toContain('if (!dependencies.resolvePricing)')
    expect(w07OrderRuntime).toContain('await dependencies.resolvePricing(validatedRequest, marketAdmission)')
    expect(w07Binding.operations.find((x: { operationId: string }) => x.operationId === 'createCommerceOrder')?.successRule)
      .toContain('W07 returns 503 without order writes')
    expect(wrangler).toContain('"binding": "W07_SUBSCRIPTION"')
    expect(wrangler).not.toContain('"binding": "D1_04"')
  })

  it('preflights buyer-market eligibility through W01 and W07 without creating an order', () => {
    expect(eligibilityRoute).toContain('export async function GET')
    expect(eligibilityRoute).toContain("authorizeOrderPermission(request, principal, 'order.read')")
    expect(eligibilityRoute).toContain('validateBuyerMarketCode(url.searchParams.get(\'buyerMarketCode\'))')
    expect(eligibilityRoute).toContain("pathname: '/commerce/market-eligibility?' + (planId === null ? 'offerId=' : 'planId=')")
    expect(eligibilityRoute).toContain('offerId !== null')
    expect(eligibilityRoute).toContain('resolveTrustedBuyerMarketCode')
    expect(eligibilityRoute).not.toContain('callW06CommerceOrderAudit')
    expect(w07OrderRuntime).toContain('handleCommerceMarketEligibilityRequest')
    expect(w07OrderRuntime).toContain("url.pathname !== '/commerce/market-eligibility'")
    expect(w07OrderRuntime).toContain('dependencies.resolveMarketAdmission({')
    const preflightHandler = w07OrderRuntime.slice(
      w07OrderRuntime.indexOf('export async function handleCommerceMarketEligibilityRequest'),
      w07OrderRuntime.indexOf('export async function handleCommerceOrderRequest'),
    )
    expect(preflightHandler).not.toContain('createOrder(')
    expect(preflightHandler).not.toContain('resolvePricing')
    expect(w07Index.indexOf('handleCommerceMarketEligibilityRequest(request, orderDependencies)'))
      .toBeLessThan(w07Index.indexOf('handleCommerceOrderRequest(request, principal, runtimeEnv, orderDependencies)'))
  })

  it('aligns the existing API inventory and existing W01-to-W07/W06 bindings without adding infrastructure', () => {
    expect(apiInventory.domains.subscription_entitlement_payment.endpoint_groups).toContain('POST /v1/commerce/orders')
    expect(apiInventory.domains.subscription_entitlement_payment.endpoint_groups).toContain('GET /v1/commerce/orders/{orderId}')
    expect(apiInventory.domains.subscription_entitlement_payment.endpoint_groups).toContain('GET /v1/commerce/market-eligibility')
    expect(w07Binding.operations.map((x: { operationId: string }) => x.operationId)).toContain('createCommerceOrder')
    expect(w07Binding.operations.map((x: { operationId: string }) => x.operationId)).toContain('getCommerceOrder')
    expect(w07Binding.operations.map((x: { operationId: string }) => x.operationId)).toContain('getCommerceMarketEligibility')
    expect(w07Binding.operations.find((x: { operationId: string }) => x.operationId === 'getCommerceMarketEligibility')?.permission).toBe('order.read')
    expect(commerceOperationPolicy.operations.some((x: { operationId: string; method?: string; path?: string; authorization?: { permission?: string } }) =>
      x.operationId === 'getCommerceMarketEligibility' && x.method === 'GET' &&
      x.path === '/commerce/market-eligibility' && x.authorization?.permission === 'order.read'))
      .toBe(true)
    expect(commerceOpenApiSync).toContain("operationId === 'getCommerceMarketEligibility' && method === 'GET'")
    expect(commerceOpenApiSync).toContain('Current market eligibility was verified; this does not reserve or guarantee a future order.')
    expect(w06Binding.operations.map((x: { operationId: string }) => x.operationId)).toContain('auditCommerceOrderCreation')
    expect(w07Binding.transport.newWorker).toBe(false)
    expect(w07Binding.transport.newDatabase).toBe(false)
    expect(w07Binding.transport.newBinding).toBe(false)
    expect(w06Binding.topologyConstraints.workerCountDelta).toBe(0)
    expect(w06Binding.topologyConstraints.databaseCountDelta).toBe(0)
  })
})
