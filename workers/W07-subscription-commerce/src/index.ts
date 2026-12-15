/// <reference types="@cloudflare/workers-types" />

import { createMembershipPlanDraft, reviseMembershipPlan, getSubscription, listActiveMembershipPlans, listCreatorMembershipPlans, listSubscriptions, parseBoundedPositiveInt, publishMembershipPlan, transitionMembershipPlanLifecycle, SubscriptionRuntimeError, validatePrincipal } from './subscription-runtime.js'
import { decideEntitlementGrantAccess } from './entitlement-grant-access-postgres.js'
import { enforceCurrentSingleArticleRightsForAccess } from './single-article-rights-access.js'
import { createAdminComplimentaryGrant, AdminComplimentaryGrantError } from './admin-complimentary-grant-runtime.js'
import { handleCommerceMarketEligibilityRequest, handleCommerceOrderRequest } from './order-http-runtime.js'
import { handleWalletReadRequest } from './wallet-read-http-runtime.js'
import { resolveCommerceOrderItems, type ResolvedCommerceOrderItems } from './order-item-resolution.js'
import {
  ArticleOfferError,
  type ArticleOfferVersion,
  createArticleOfferDraftPostgres,
  getOwnedArticleOfferPostgres,
  getPublicArticleOfferPostgres,
  markArticleOfferRightsPendingPostgres,
  reviseArticleOfferPostgres,
  suspendArticleOfferPostgres,
  publishArticleOfferPostgres,
} from './article-offer-postgres.js'
import { resolveActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js'
import { createMerchantOnboardingPostgres, MerchantOnboardingError } from './merchant-onboarding-postgres.js'
import { declareCreatorMarketsPostgres, listCreatorMarketsPostgres, CreatorMarketDeclarationError } from './creator-market-declaration-postgres.js'
import { submitCreatorMarketQualificationPostgres } from './creator-market-qualification-postgres.js'
import { applyDemoTaxPricing, isDemoPricingEnabled } from './demo-tax-pricing.js'
import { applyTaxJarSandboxPricing } from './taxjar-sandbox-pricing.js'
import { handleCouponManagementRequest } from './coupon-http-runtime.js'
import { handleCommercePaymentIntentRequest } from './payment-intent-http-runtime.js'
import { handleCommerceRefundRequest } from './refund-http-runtime.js'
import { handleCommerceBillingReadRequest } from './billing-read-http-runtime.js'
import { handleHyperswitchWebhookRequest } from './payment-webhook-http-runtime.js'
import { handleRevenueCatWebhookRequest } from './revenuecat-webhook-http-runtime.js'
import { claimMembershipGift, deliverMembershipGiftGrantOutbox, expireReadyMembershipGifts, listMembershipGiftsForActor, requeueDeadMembershipGiftGrantOutbox, GiftMembershipStoreError } from './membership-gift-store-postgres.js'
import { handleSumsubBuyerJurisdictionWebhookRequest } from './sumsub-webhook-http-runtime.js'
import { handleSumsubBuyerVerificationSessionRequest } from './sumsub-verification-session-http-runtime.js'
import { handleRevenueCatSubscriberReconciliationRequest } from './revenuecat-subscriber-reconciliation-runtime.js'
import { previewSubscriptionPlanChange } from './subscription-plan-change-preview.js'
import { createSubscriptionPlanUpgradeCheckout } from './subscription-plan-change-checkout.js'
import { getScheduledPlanChangeStore, scheduleSubscriptionPlanDowngrade, scheduleSubscriptionBillingIntervalChange } from './subscription-plan-change-schedule.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'
import { startSubscriptionTrialPostgres } from './subscription-trial-postgres.js'
import { acceptTrialTermsPostgres, createTrialTermsPostgres } from './subscription-trial-consent-postgres.js'
import { listOwnedSavedPaymentMethods, revokeOwnedSavedPaymentMethod, PaymentMethodRuntimeError } from './payment-method-runtime.js'
import { getW07PaymentMethodReadStore, getW07PaymentWebhookPostgresPool } from './neon/payment-method-read-runtime.js'
import { handleCreatorRevenueAllocationRequest } from './creator-revenue-allocation-http-runtime.js'
import { handleCreatorRevenueAllocationSourceRequest } from './creator-revenue-allocation-source-http-runtime.js'
import { handlePay007IpAuthorityRequest } from './pay007-ip-authority-http-runtime.js'
import { Pay007D20CommercialAuthorityError, fetchPay007D20CommercialSnapshot, fetchPay007D20CommercialSnapshots } from './pay007-d20-commercial-snapshot.js'
import {
  getW07MembershipPostgresPool,
} from './neon/membership-database-runtime.js'
import { resolveDemoCommercePricing, resolveDemoRenewalPricing } from './demo-commerce-pricing-resolver.js'
import { runRenewalScheduledBatch } from './renewal-scheduler.js'
import { getW07RenewalCycleStore } from './renewal-cycle-postgres.js'
import { transitionSubscriptionLifecycle } from './subscription-lifecycle-runtime.js'
import { expirePaidGroupSeatPools, GroupSeatPoolLifecycleError } from './group-seat-pool-lifecycle-postgres.js'
import { assignPaidGroupSeat, reclaimPaidGroupSeat, transferPaidGroupSeat, GroupSeatAssignmentError } from './group-seat-assignment-postgres.js'
import { consumeJurisdictionPolicyReviewApprovalPostgres, createJurisdictionPolicyDraftPostgres, JurisdictionPolicyRegistryError, type CreateJurisdictionPolicyDraftInput } from './jurisdiction-policy-registry-postgres.js'

interface RateLimitBinding { limit(input: { key: string }): Promise<{ success: boolean }> }
interface Env {
  W07_DATABASE_DRIVER?: string
  CREATOR_REVENUE_ALLOCATION_ENABLED?: string
  HYPERDRIVE_FINANCE_DB?: { connectionString?: string }
  W07_MEMBERSHIP_DATABASE_DRIVER?: string
  HYPERDRIVE_MEMBERSHIP_DB?: { connectionString?: string }
  W06_GOVERNANCE?: Fetcher
  MEMBERSHIP_RENEWAL_ENABLED?: string
  MEMBERSHIP_GIFT_ENABLED?: string
  PAID_GROUP_SEAT_EXPIRY_ENABLED?: string
  PAID_GROUP_SEAT_ASSIGNMENT_ENABLED?: string
  HYPERSWITCH_ENVIRONMENT?: string
  COMMERCE_PRICING_MODE?: string
  HYPERSWITCH_API_KEY?: string
  HYPERSWITCH_MERCHANT_ID?: string
  HYPERSWITCH_WEBHOOK_SECRET?: string
  SUMSUB_WEBHOOK_SECRET?: string
  SUMSUB_APP_TOKEN?: string
  SUMSUB_SECRET_KEY?: string
  SUMSUB_VERIFICATION_LEVEL?: string
  SUMSUB_ENVIRONMENT?: string
  REVENUECAT_WEBHOOK_AUTHORIZATION?: string
  REVENUECAT_WEBHOOK_SIGNING_SECRET?: string
  REVENUECAT_ALLOWED_APP_IDS?: string
  REVENUECAT_SECRET_API_KEY?: string
  COMMERCE_DEMO_TAX_PROVIDER?: string
  TAXJAR_SANDBOX_API_KEY?: string
  TAXJAR_DEMO_FROM_STREET?: string
  TAXJAR_DEMO_FROM_CITY?: string
  TAXJAR_DEMO_FROM_STATE?: string
  TAXJAR_DEMO_FROM_ZIP?: string
  TAXJAR_DEMO_TO_STREET?: string
  TAXJAR_DEMO_TO_CITY?: string
  TAXJAR_DEMO_TO_STATE?: string
  TAXJAR_DEMO_TO_ZIP?: string
  SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER?: RateLimitBinding
  SUBSCRIPTION_READ_LIMITER?: RateLimitBinding
  SUBSCRIPTION_WRITE_LIMITER?: RateLimitBinding
}

const requirePaymentMethodReadStore = (env: Env) => {
  const store = getW07PaymentMethodReadStore(env)
  if (!store) throw new PaymentMethodRuntimeError('SERVICE_UNAVAILABLE', 503)
  return store
}

const getRateKey = (request: Request): string => {
  const principal = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
  if (principal.length > 0 && principal.length <= 256) return 'principal:' + principal
  const clientIp = request.headers.get('X-LuckRead-Client-IP')?.trim() ?? ''
  if (clientIp.length > 0 && clientIp.length <= 128) return 'client:' + clientIp
  return 'transport:W01'
}

const applyRateLimit = async (limiter: RateLimitBinding, key: string): Promise<void> => {
  try {
    const result = await limiter.limit({ key })
    if (!result.success) throw new SubscriptionRuntimeError('RATE_LIMITED', 429)
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError) throw error
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
}

const enforceRateLimit = async (request: Request, env: Env, operationOverride?: 'read' | 'write'): Promise<void> => {
  const operation = operationOverride ?? (request.method === 'GET' ? 'read' : 'write')
  const originLimiter = env.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
  if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  await applyRateLimit(originLimiter, 'origin:' + operation)

  const actorLimiter = operation === 'read' ? env.SUBSCRIPTION_READ_LIMITER : env.SUBSCRIPTION_WRITE_LIMITER
  if (!actorLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  await applyRateLimit(actorLimiter, operation + ':' + getRateKey(request))
}

const json = (body: unknown, status = 200, etag?: string) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(etag ? { ETag: etag } : {}) } })

// D20 authority snapshots stay inside W07 and are never returned to creator clients.
const toArticleOfferVersionResponse = (offer: ArticleOfferVersion) => ({
  offerId: offer.offerId, version: offer.version, contentId: offer.contentId, creatorId: offer.creatorId,
  ipId: offer.ipId, contentVersion: offer.contentVersion, priceMinor: offer.priceMinor,
  currency: offer.currency, territoryCodes: offer.territoryCodes,
  rightsDecisionId: offer.rightsDecisionId, rightsDecisionVersion: offer.rightsDecisionVersion,
  priceDecisionRef: offer.priceDecisionRef, createdBy: offer.createdBy, createdAt: offer.createdAt,
})

const requireTransport = (request: Request, expectedCaller = 'W01'): void => {
  if (request.headers.get('X-LuckRead-Caller') !== expectedCaller || request.headers.get('X-LuckRead-Transport-Version') !== '1.0' || !request.headers.get('X-LuckRead-Correlation-Id')?.trim()) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
}

const requirePrincipal = (request: Request): string => { requireTransport(request); return validatePrincipal(request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? '') }

const requireLayer = (request: Request): void => {
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  if (!/^L[0-8]$/.test(layer) || Number(layer.slice(1)) < 2) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
}

const parseSegments = (pathname: string): string[] => pathname.split('/').filter(Boolean).map((segment) => { try { return decodeURIComponent(segment) } catch { throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400) } })

const requireCreatorLayer = (request: Request): void => {
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  if (!/^L[0-8]$/.test(layer) || Number(layer.slice(1)) < 3) {
    throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
  }
}

const requireVerifiedCreatorId = (request: Request): string => {
  const creatorId = request.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() ?? ''
  if (!creatorId || creatorId.length > 256) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
  return validatePrincipal(creatorId)
}

const readJsonBody = async (request: Request): Promise<unknown> => {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 16_384) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  if (!request.body) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > 16_384) {
        await reader.cancel()
        throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
      }
      chunks.push(part.value)
    }
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError) throw error
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
}

type Operation =
  | { operation: 'listPlans'; subscriptionId: null }
  | { operation: 'listOwnedPlans'; subscriptionId: null }
  | { operation: 'createPlan'; subscriptionId: null }
  | { operation: 'list'; subscriptionId: null }
  | { operation: 'get'; subscriptionId: string }
  | { operation: 'planChangePreview'; subscriptionId: string }
  | { operation: 'planUpgradeCheckout'; subscriptionId: string }
  | { operation: 'planDowngradeSchedule'; subscriptionId: string }
  | { operation: 'planBillingIntervalSchedule'; subscriptionId: string }
  | { operation: 'trialStart'; subscriptionId: null }
  | { operation: 'subscriptionLifecycle'; subscriptionId: string; action: 'cancel' | 'pause' | 'resume' }

const toOperation = (method: string, segments: string[]): Operation | null => {
  if (segments.length === 1 && segments[0] === 'plans' && method === 'GET') return { operation: 'listPlans', subscriptionId: null }
  if (segments.length === 2 && segments[0] === 'membership' && segments[1] === 'plans' && method === 'GET') return { operation: 'listOwnedPlans', subscriptionId: null }
  if (segments.length === 2 && segments[0] === 'membership' && segments[1] === 'plans' && method === 'POST') return { operation: 'createPlan', subscriptionId: null }
  if (segments.length === 2 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && method === 'GET') return { operation: 'list', subscriptionId: null }
  if (segments.length === 3 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && segments[2] === 'trial' && method === 'POST') return { operation: 'trialStart', subscriptionId: null }
  if (segments.length === 3 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && method === 'GET') return { operation: 'get', subscriptionId: segments[2] }
  if (segments.length === 4 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && ['cancel', 'pause', 'resume'].includes(segments[3]!) && method === 'POST') return { operation: 'subscriptionLifecycle', subscriptionId: segments[2]!, action: segments[3] as 'cancel' | 'pause' | 'resume' }
  if (segments.length === 4 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && segments[3] === 'change-plan-preview' && method === 'GET') return { operation: 'planChangePreview', subscriptionId: segments[2] }
  if (segments.length === 5 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && segments[3] === 'change-plan' && segments[4] === 'checkout' && method === 'POST') return { operation: 'planUpgradeCheckout', subscriptionId: segments[2] }
  if (segments.length === 5 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && segments[3] === 'change-plan' && segments[4] === 'schedule' && method === 'POST') return { operation: 'planDowngradeSchedule', subscriptionId: segments[2] }
  if (segments.length === 5 && segments[0] === 'memberships' && segments[1] === 'subscriptions' && segments[3] === 'change-plan' && segments[4] === 'interval-schedule' && method === 'POST') return { operation: 'planBillingIntervalSchedule', subscriptionId: segments[2] }
  return null
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const runtimeEnv = env
      const pay007IpAuthorityResponse = await handlePay007IpAuthorityRequest(request, {
        w06: runtimeEnv.W06_GOVERNANCE,
        assertW03Transport: (incoming) => requireTransport(incoming, 'W03'),
        applyRateLimit: async () => {
          const limiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
          if (!limiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          await applyRateLimit(limiter, 'origin:pay007-ip-authority')
        },
        getVerifiedCreatorId: (incoming) => {
          const creatorId = incoming.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() ?? ''
          if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(creatorId)) {
            throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
          }
          return creatorId
        },
      })
      if (pay007IpAuthorityResponse) return pay007IpAuthorityResponse
      const creatorRevenueAllocationSourceResponse = await handleCreatorRevenueAllocationSourceRequest(request, {
        enabled: runtimeEnv.CREATOR_REVENUE_ALLOCATION_ENABLED === 'true',
        assertTransport: (incoming) => requireTransport(incoming, 'W01'),
        requirePrincipal,
        requireVerifiedCreatorId: (incoming) => {
          const creatorId = incoming.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() ?? ''
          if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(creatorId)) {
            throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
          }
          return creatorId
        },
        applyRateLimit: async () => {
          const limiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
          if (!limiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          await applyRateLimit(limiter, 'origin:creator-revenue-allocation-source')
        },
        getPool: () => getW07PaymentWebhookPostgresPool(runtimeEnv),
        w06: runtimeEnv.W06_GOVERNANCE,
      })
      if (creatorRevenueAllocationSourceResponse) return creatorRevenueAllocationSourceResponse
      const creatorRevenueAllocationResponse = await handleCreatorRevenueAllocationRequest(request, {
        enabled: runtimeEnv.CREATOR_REVENUE_ALLOCATION_ENABLED === 'true',
        assertTransport: (incoming) => requireTransport(incoming, 'W01'),
        applyRateLimit: async () => {
          const limiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
          if (!limiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          await applyRateLimit(limiter, 'origin:creator-revenue-allocation')
        },
        getPool: () => getW07PaymentWebhookPostgresPool(runtimeEnv),
        requirePrincipal,
        requireCreatorLayer,
        requireVerifiedCreatorId,
      })
      if (creatorRevenueAllocationResponse) return creatorRevenueAllocationResponse
      // W10 is the only admitted scheduler. This private service-binding
      // endpoint delegates all commerce and membership writes back to W07.
      if (new URL(request.url).pathname === '/internal/renewals/w10/scheduled-batch') {
        if (request.method !== 'POST') {
          return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        }
        requireTransport(request, 'W10')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        if (runtimeEnv.MEMBERSHIP_RENEWAL_ENABLED !== 'true' ||
            !isDemoPricingEnabled(runtimeEnv.COMMERCE_PRICING_MODE, runtimeEnv.HYPERSWITCH_ENVIRONMENT) ||
            !['synthetic', 'taxjar-sandbox'].includes(runtimeEnv.COMMERCE_DEMO_TAX_PROVIDER ?? '')) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:renewal')
        const input = await readJsonBody(request)
        if (typeof input !== 'object' || input === null || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 0) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const result = await runRenewalScheduledBatch(runtimeEnv, {
          maxCyclesPerBatch: 1,
          resolvePricing: (pricingInput) => resolveDemoRenewalPricing(runtimeEnv, pricingInput),
        })
        return json({ data: result, requestId: crypto.randomUUID() })
      }

      if (new URL(request.url).pathname === '/commerce/membership-gifts') {
        if (runtimeEnv.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } })
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireLayer(request)
        const url = new URL(request.url)
        const limit = parseBoundedPositiveInt(url.searchParams.get('limit'), 20, 50)
        const cursor = url.searchParams.get('cursor')
        const result = await listMembershipGiftsForActor(getW07MembershipPostgresPool(runtimeEnv), {
          actorId, limit, cursor,
        })
        return json({ data: result, requestId: crypto.randomUUID() }, 200)
      }

      // W01 is the only caller: it verifies active W08 memberships and exact-scope CASL permission.
      // W07 remains the sole writer of paid seat inventory and GROUP_SEAT grants.
      const groupSeatAssignmentPath = new URL(request.url).pathname
      if ([
        '/internal/group-seat-pools/w01/assign',
        '/internal/group-seat-pools/w01/reclaim',
        '/internal/group-seat-pools/w01/transfer',
      ].includes(groupSeatAssignmentPath)) {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorUserId = requirePrincipal(request)
        requireLayer(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        }
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = input as Record<string, unknown>
        const assign = groupSeatAssignmentPath.endsWith('/assign')
        const reclaim = groupSeatAssignmentPath.endsWith('/reclaim')
        const transfer = groupSeatAssignmentPath.endsWith('/transfer')
        const replayOnly = transfer && body.replayOnly === true
        const allowed = assign
          ? new Set(['groupWorkspaceId', 'membershipId', 'beneficiaryUserId'])
          : reclaim
            ? new Set(['groupWorkspaceId', 'membershipId'])
            : replayOnly
              ? new Set(['groupWorkspaceId', 'fromMembershipId', 'toMembershipId', 'replayOnly'])
              : new Set(['groupWorkspaceId', 'fromMembershipId', 'toMembershipId', 'toBeneficiaryUserId'])
        if (Object.keys(body).length !== allowed.size || Object.keys(body).some(key => !allowed.has(key)) ||
            typeof body.groupWorkspaceId !== 'string' ||
            (assign && (typeof body.membershipId !== 'string' || typeof body.beneficiaryUserId !== 'string')) ||
            (reclaim && typeof body.membershipId !== 'string') ||
            (transfer && (typeof body.fromMembershipId !== 'string' || typeof body.toMembershipId !== 'string' ||
              (replayOnly ? body.toBeneficiaryUserId !== undefined : typeof body.toBeneficiaryUserId !== 'string') ||
              (body.replayOnly !== undefined && typeof body.replayOnly !== 'boolean')))) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        if ((assign || (transfer && !replayOnly)) && runtimeEnv.PAID_GROUP_SEAT_ASSIGNMENT_ENABLED !== 'true') {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        try {
          const pool = getW07MembershipPostgresPool(runtimeEnv)
          const now = new Date().toISOString()
          const data = assign
            ? await assignPaidGroupSeat(pool, {
                groupWorkspaceId: body.groupWorkspaceId as string,
                membershipId: body.membershipId as string,
                beneficiaryUserId: body.beneficiaryUserId as string,
                actorUserId,
                idempotencyKey,
                correlationId,
                now,
              })
            : reclaim
              ? await reclaimPaidGroupSeat(pool, {
                  groupWorkspaceId: body.groupWorkspaceId as string,
                  membershipId: body.membershipId as string,
                  actorUserId,
                  idempotencyKey,
                  correlationId,
                  now,
                })
              : await transferPaidGroupSeat(pool, {
                  groupWorkspaceId: body.groupWorkspaceId as string,
                  fromMembershipId: body.fromMembershipId as string,
                  toMembershipId: body.toMembershipId as string,
                  toBeneficiaryUserId: replayOnly ? null : body.toBeneficiaryUserId as string,
                  replayOnly,
                  actorUserId,
                  idempotencyKey,
                  correlationId,
                  now,
                })
          return json({ data, requestId: crypto.randomUUID() })
        } catch (error) {
          if (error instanceof GroupSeatAssignmentError) {
            throw new SubscriptionRuntimeError(
              error.code === 'VALIDATION_FAILED' ? 'VALIDATION_FAILED' :
                error.code === 'CONFLICT' ? 'CONFLICT' : 'SERVICE_UNAVAILABLE',
              error.status,
            )
          }
          throw error
        }
      }

      // W10 owns bounded maintenance; no additional scheduler or database connection is introduced.
      // W10 owns scheduling; W07 performs all paid seat and GROUP_SEAT grant mutations.
      if (new URL(request.url).pathname === '/internal/group-seat-pools/w10/expire-due') {
        if (runtimeEnv.PAID_GROUP_SEAT_EXPIRY_ENABLED !== 'true') {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        requireTransport(request, 'W10')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:group-seat-expiry')
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input as Record<string, unknown>).length !== 0) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const data = await expirePaidGroupSeatPools(getW07MembershipPostgresPool(runtimeEnv), {
            now: new Date().toISOString(),
            limit: 50,
          })
          return json({ data, requestId: crypto.randomUUID() })
        } catch (error) {
          if (error instanceof GroupSeatPoolLifecycleError) {
            throw new SubscriptionRuntimeError(
              error.code === 'VALIDATION_FAILED' ? 'VALIDATION_FAILED' : 'SERVICE_UNAVAILABLE',
              error.status,
            )
          }
          throw error
        }
      }

      if (new URL(request.url).pathname === '/internal/membership-gifts/w10/maintenance') {
        if (runtimeEnv.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        requireTransport(request, 'W10')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:membership-gift-maintenance')
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input as Record<string, unknown>).length !== 0) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const pool = getW07MembershipPostgresPool(runtimeEnv)
        const now = new Date().toISOString()
        const expired = await expireReadyMembershipGifts(pool, now, 100)
        const requeued = await requeueDeadMembershipGiftGrantOutbox(pool, now, 25)
        return json({ data: { expired, requeued }, requestId: crypto.randomUUID() })
      }

      if (new URL(request.url).pathname === '/commerce/membership-gifts/claim') {
        if (runtimeEnv.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const recipientId = requirePrincipal(request)
        requireLayer(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 1 ||
            typeof (input as Record<string, unknown>).claimToken !== 'string' ||
            ((input as Record<string, unknown>).claimToken as string).length > 512) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const claimToken = (input as Record<string, unknown>).claimToken as string
          const grantKeyDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(recipientId + ':' + idempotencyKey + ':' + claimToken))
          const stableGrantId = 'giftgrant_' + Array.from(new Uint8Array(grantKeyDigest)).map(value => value.toString(16).padStart(2, '0')).join('')
          const result = await claimMembershipGift(getW07MembershipPostgresPool(runtimeEnv), {
            claimToken,
            recipientId,
            grantId: stableGrantId,
            idempotencyKey,
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')!.trim(),
            now: new Date().toISOString(),
          })
          return json({ data: result }, 200)
        } catch (error) {
          if (error instanceof GiftMembershipStoreError) return json({
            error: { code: error.code, message: 'membership gift claim was not completed', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      // W10 invokes this bounded endpoint from its existing scheduled workflow.
      if (new URL(request.url).pathname === '/internal/membership-gifts/w10/grant-outbox') {
        if (runtimeEnv.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        requireTransport(request, 'W10')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:membership-gift-outbox')
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input as Record<string, unknown>).length !== 0) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const pool = getW07MembershipPostgresPool(runtimeEnv)
        let delivered = 0
        for (let i = 0; i < 10; i++) {
          try {
            if (!await deliverMembershipGiftGrantOutbox(pool, new Date().toISOString())) break
            delivered++
          } catch (error) {
            if (error instanceof GiftMembershipStoreError) return json({
              data: { delivered, outcome: 'RETRY_REQUIRED' },
              requestId: crypto.randomUUID(),
            }, 202)
            throw error
          }
        }
        return json({ data: { delivered, outcome: 'DRAINED' }, requestId: crypto.randomUUID() })
      }

      // Provider webhooks have no user session. Apply the existing global write
      // limiter and validate the private W01 transport before normal principal
      // and layer checks; do not introduce a new rate-limit namespace.
      if (new URL(request.url).pathname === '/internal/webhooks/hyperswitch') {
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:webhook')
        const webhookResponse = await handleHyperswitchWebhookRequest(request, runtimeEnv)
        if (webhookResponse) return webhookResponse
      }

      if (new URL(request.url).pathname === '/internal/webhooks/revenuecat') {
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:webhook')
        const webhookResponse = await handleRevenueCatWebhookRequest(request, runtimeEnv)
        if (webhookResponse) return webhookResponse
      }

      if (new URL(request.url).pathname === '/internal/webhooks/sumsub/buyer-jurisdiction') {
        const originLimiter = runtimeEnv.SUBSCRIPTION_ORIGIN_GLOBAL_LIMITER
        if (!originLimiter) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        await applyRateLimit(originLimiter, 'origin:webhook')
        const webhookResponse = await handleSumsubBuyerJurisdictionWebhookRequest(request, runtimeEnv)
        if (webhookResponse) return webhookResponse
      }

      if (new URL(request.url).pathname === '/internal/buyer-jurisdiction/verification-session') {
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const buyerUserId = requirePrincipal(request)
        const sessionRequest = new Request(request, {
          headers: new Headers(request.headers),
        })
        sessionRequest.headers.set('X-LuckRead-Principal-User-Id', buyerUserId)
        const sessionResponse = await handleSumsubBuyerVerificationSessionRequest(sessionRequest, runtimeEnv)
        if (sessionResponse) return sessionResponse
      }

      if (new URL(request.url).pathname === '/internal/subscriptions/reconcile-revenuecat') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        requirePrincipal(request)
        requireLayer(request)
        const reconciliationResponse = await handleRevenueCatSubscriberReconciliationRequest(request, runtimeEnv)
        if (reconciliationResponse) return reconciliationResponse
      }

      if (new URL(request.url).pathname === '/internal/article-offers') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        }
        const input = await readJsonBody(request)
        const allowed = new Set(['contentId', 'contentVersion', 'ipId', 'priceMinor', 'currency', 'territoryCodes'])
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== allowed.size ||
            Object.keys(input as Record<string, unknown>).some(key => !allowed.has(key)) ||
            typeof (input as Record<string, unknown>).contentId !== 'string' ||
            typeof (input as Record<string, unknown>).contentVersion !== 'string' ||
            typeof (input as Record<string, unknown>).ipId !== 'string' ||
            !Number.isSafeInteger((input as Record<string, unknown>).priceMinor) ||
            typeof (input as Record<string, unknown>).currency !== 'string' ||
            !Array.isArray((input as Record<string, unknown>).territoryCodes)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const now = new Date().toISOString()
          const correlationId = request.headers.get('X-LuckRead-Correlation-Id')!.trim()
          let ipAuthoritySnapshots: Awaited<ReturnType<typeof fetchPay007D20CommercialSnapshots>>
          try {
            ipAuthoritySnapshots = await fetchPay007D20CommercialSnapshots(runtimeEnv.W06_GOVERNANCE, {
              ipId: (input as Record<string, unknown>).ipId as string,
              creatorId: verifiedCreatorId,
              territoryCodes: (input as Record<string, unknown>).territoryCodes as string[],
              at: now, correlationId,
            })
          } catch (error) {
            if (error instanceof Pay007D20CommercialAuthorityError && error.code === 'AUTHORITY_INVALID') {
              throw new ArticleOfferError('CONFLICT', 409)
            }
            throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
          }
          const result = await createArticleOfferDraftPostgres(getW07MembershipPostgresPool(runtimeEnv), {
            actorId, verifiedCreatorId, idempotencyKey,
            input: {
              contentId: (input as Record<string, unknown>).contentId as string,
              creatorId: verifiedCreatorId,
              ipId: (input as Record<string, unknown>).ipId as string,
              ipAuthoritySnapshotsJson: JSON.stringify(ipAuthoritySnapshots),
              contentVersion: (input as Record<string, unknown>).contentVersion as string,
              priceMinor: Number((input as Record<string, unknown>).priceMinor),
              currency: (input as Record<string, unknown>).currency as string,
              territoryCodes: (input as Record<string, unknown>).territoryCodes as string[],
            },
            now,
            requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId,
          })
          return json({ data: {
            offerId: result.offerId, contentId: result.contentId, creatorId: result.creatorId,
            status: result.status, version: result.version, currentVersion: result.currentVersion,
            offer: toArticleOfferVersionResponse(result.offer), replayed: result.replayed,
          }, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201, '"lr-offer-v' + result.version + '"')
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'article offer draft was not admitted', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      const publicArticleOfferMatch = /^\/commerce\/article-offers\/([^/]+)$/.exec(new URL(request.url).pathname)
      if (request.method === 'GET' && publicArticleOfferMatch) {
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        try {
          const result = await getPublicArticleOfferPostgres(
            getW07MembershipPostgresPool(runtimeEnv),
            decodeURIComponent(publicArticleOfferMatch[1]!),
          )
          return json({ data: {
            offerId: result.offerId, contentId: result.contentId, creatorId: result.creatorId,
            status: result.status, currentVersion: result.currentVersion, version: result.version,
            offer: {
              version: result.offer.version, priceMinor: result.offer.priceMinor,
              currency: result.offer.currency, territoryCodes: result.offer.territoryCodes,
            },
          }, requestId: crypto.randomUUID() }, 200, '"lr-offer-v' + result.version + '"')
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'active article offer could not be read', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      const articleOfferRead = /^\/internal\/article-offers\/([^/]+)$/.exec(new URL(request.url).pathname)
      if (request.method === 'GET' && articleOfferRead) {
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        try {
          const result = await getOwnedArticleOfferPostgres(
            getW07MembershipPostgresPool(runtimeEnv),
            verifiedCreatorId,
            decodeURIComponent(articleOfferRead[1]!),
          )
          return json({ data: {
            offerId: result.offerId, contentId: result.contentId, creatorId: result.creatorId,
            status: result.status, version: result.version, currentVersion: result.currentVersion,
            offer: result.offer,
          }, requestId: crypto.randomUUID() }, 200, '"lr-offer-v' + result.version + '"')
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'article offer could not be read', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      const articleOfferRevision = /^\/internal\/article-offers\/([^/]+)$/.exec(new URL(request.url).pathname)
      if (request.method === 'PUT' && articleOfferRevision) {
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        const match = /^"lr-offer-v([1-9][0-9]*)"$/.exec(request.headers.get('If-Match') ?? '')
        if (!match) throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        const input = await readJsonBody(request)
        const allowed = new Set(['contentVersion', 'ipId', 'priceMinor', 'currency', 'territoryCodes'])
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== allowed.size ||
            Object.keys(input as Record<string, unknown>).some(key => !allowed.has(key)) ||
            typeof (input as Record<string, unknown>).contentVersion !== 'string' ||
            typeof (input as Record<string, unknown>).ipId !== 'string' ||
            !Number.isSafeInteger((input as Record<string, unknown>).priceMinor) ||
            typeof (input as Record<string, unknown>).currency !== 'string' ||
            !Array.isArray((input as Record<string, unknown>).territoryCodes)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const now = new Date().toISOString()
          const correlationId = request.headers.get('X-LuckRead-Correlation-Id')!.trim()
          let ipAuthoritySnapshots: Awaited<ReturnType<typeof fetchPay007D20CommercialSnapshots>>
          try {
            ipAuthoritySnapshots = await fetchPay007D20CommercialSnapshots(runtimeEnv.W06_GOVERNANCE, {
              ipId: (input as Record<string, unknown>).ipId as string,
              creatorId: verifiedCreatorId,
              territoryCodes: (input as Record<string, unknown>).territoryCodes as string[],
              at: now, correlationId,
            })
          } catch {
            throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
          }
          const result = await reviseArticleOfferPostgres(getW07MembershipPostgresPool(runtimeEnv), {
            actorId, verifiedCreatorId, offerId: decodeURIComponent(articleOfferRevision[1]!),
            expectedVersion: Number(match[1]),
            input: {
              contentVersion: (input as Record<string, unknown>).contentVersion as string,
              ipId: (input as Record<string, unknown>).ipId as string,
              ipAuthoritySnapshotsJson: JSON.stringify(ipAuthoritySnapshots),
              priceMinor: Number((input as Record<string, unknown>).priceMinor),
              currency: (input as Record<string, unknown>).currency as string,
              territoryCodes: (input as Record<string, unknown>).territoryCodes as string[],
            },
            now,
            requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId,
          })
          return json({ data: {
            offerId: result.offerId, contentId: result.contentId, creatorId: result.creatorId,
            status: result.status, version: result.version, currentVersion: result.currentVersion,
            offer: result.offer, replayed: result.replayed,
          }, requestId: crypto.randomUUID() }, 200, '"lr-offer-v' + result.version + '"')
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'article offer revision was not admitted', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      const articleOfferSuspend = /^\/internal\/article-offers\/([^/]+)\/suspend$/.exec(new URL(request.url).pathname)
      if (request.method === 'POST' && articleOfferSuspend) {
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const input = await readJsonBody(request)
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey) ||
            !input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 2 ||
            !Number.isSafeInteger((input as Record<string, unknown>).expectedVersion) ||
            typeof (input as Record<string, unknown>).reasonCode !== 'string') {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const result = await suspendArticleOfferPostgres(getW07MembershipPostgresPool(runtimeEnv), {
            actorId, verifiedCreatorId, offerId: decodeURIComponent(articleOfferSuspend[1]!),
            expectedVersion: Number((input as Record<string, unknown>).expectedVersion),
            reasonCode: (input as Record<string, unknown>).reasonCode as string,
            idempotencyKey, now: new Date().toISOString(),
            requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')!.trim(),
          })
          return json({ data: {
            offerId: result.offerId, status: result.status, version: result.version,
            currentVersion: result.currentVersion, replayed: result.replayed,
          }, requestId: crypto.randomUUID() }, 200)
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'article offer suspension was not admitted', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      const articleOfferRightsSubmitted = /^\/internal\/article-offers\/([^/]+)\/rights-submitted$/.exec(new URL(request.url).pathname)
      if (request.method === 'POST' && articleOfferRightsSubmitted) {
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const input = await readJsonBody(request)
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey) ||
            !input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 2 ||
            typeof (input as Record<string, unknown>).rightsRequestId !== 'string' ||
            !Number.isSafeInteger((input as Record<string, unknown>).expectedVersion)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const result = await markArticleOfferRightsPendingPostgres(
            getW07MembershipPostgresPool(runtimeEnv), {
              actorId, verifiedCreatorId, offerId: decodeURIComponent(articleOfferRightsSubmitted[1]!),
              rightsRequestId: (input as Record<string, unknown>).rightsRequestId as string,
              expectedVersion: Number((input as Record<string, unknown>).expectedVersion),
              now: new Date().toISOString(),
              requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
              correlationId: request.headers.get('X-LuckRead-Correlation-Id')!.trim(),
            },
          )
          return json({ data: {
            offerId: result.offerId, status: result.status, version: result.version,
            currentVersion: result.currentVersion, rightsRequestId: (input as Record<string, unknown>).rightsRequestId,
            replayed: result.replayed,
          }, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
        } catch (error) {
          if (error instanceof ArticleOfferError) return json({
            error: { code: error.code, message: 'article offer rights submission was not admitted', details: {} },
            requestId: crypto.randomUUID(),
          }, error.status)
          throw error
        }
      }

      if (new URL(request.url).pathname === '/internal/article-offers/publish') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        requireCreatorLayer(request)
        const verifiedCreatorId = requireVerifiedCreatorId(request)
        if (!runtimeEnv.W06_GOVERNANCE) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const input = await readJsonBody(request)
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey) ||
            !input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 2 ||
            !Object.hasOwn(input, 'offerId') || !Object.hasOwn(input, 'expectedVersion') ||
            typeof (input as Record<string, unknown>).offerId !== 'string' ||
            !Number.isSafeInteger((input as Record<string, unknown>).expectedVersion)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        try {
          const result = await publishArticleOfferPostgres({
            pool: getW07MembershipPostgresPool(runtimeEnv),
            w06: runtimeEnv.W06_GOVERNANCE,
            actorId,
            verifiedCreatorId,
            offerId: (input as Record<string, unknown>).offerId as string,
            expectedVersion: Number((input as Record<string, unknown>).expectedVersion),
            idempotencyKey,
            now: new Date().toISOString(),
            requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID(),
          })
          return json({ data: {
            offerId: result.offerId, status: result.status, version: result.version,
            currentVersion: result.currentVersion, rightsDecisionId: result.offer.rightsDecisionId,
            rightsDecisionVersion: result.offer.rightsDecisionVersion,
          }, requestId: crypto.randomUUID() })
        } catch (error) {
          if (error instanceof ArticleOfferError) {
            return json({ error: { code: error.code, message: 'article offer publication was not admitted', details: {} },
              requestId: crypto.randomUUID() }, error.status)
          }
          throw error
        }
      }

      // W03 receives only a bounded decision derived from persisted entitlement Grants.
      if (new URL(request.url).pathname === '/internal/entitlements/decision') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W03')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const beneficiaryId = validatePrincipal(request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? '')
        requireLayer(request)
        const input = await readJsonBody(request)
        const allowedKeys = new Set(['entitlementKey', 'resourceScopeType', 'resourceScopeId', 'resourceOwnerId'])
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length < 3 ||
            Object.keys(input as Record<string, unknown>).length > allowedKeys.size ||
            Object.keys(input as Record<string, unknown>).some(key => !allowedKeys.has(key)) ||
            typeof (input as { entitlementKey?: unknown }).entitlementKey !== 'string' ||
            typeof (input as { resourceScopeType?: unknown }).resourceScopeType !== 'string' ||
            typeof (input as { resourceScopeId?: unknown }).resourceScopeId !== 'string' ||
            (['CONTENT', 'GLOBAL'].includes(String((input as { resourceScopeType?: unknown }).resourceScopeType)) &&
              typeof (input as { resourceOwnerId?: unknown }).resourceOwnerId !== 'string') ||
            (!['CONTENT', 'GLOBAL'].includes(String((input as { resourceScopeType?: unknown }).resourceScopeType)) &&
              Object.hasOwn(input as object, 'resourceOwnerId'))) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = input as { entitlementKey: string; resourceScopeType: string; resourceScopeId: string; resourceOwnerId?: string }
        if (!/^[a-z][a-z0-9._-]{0,159}$/.test(body.entitlementKey) ||
            !['CREATOR', 'CONTENT', 'COLLECTION', 'GLOBAL'].includes(body.resourceScopeType)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const resourceScopeId = validatePrincipal(body.resourceScopeId)
        const membershipStore = getW07MembershipPostgresPool(runtimeEnv)
        const now = new Date().toISOString()
        const resourceOwnerId = body.resourceScopeType === 'CONTENT' || body.resourceScopeType === 'GLOBAL'
          ? validatePrincipal(body.resourceOwnerId!)
          : undefined
        const decision = await decideEntitlementGrantAccess(membershipStore, {
          beneficiaryId,
          entitlementKey: body.entitlementKey,
          resourceScopeType: body.resourceScopeType as 'CREATOR' | 'CONTENT' | 'COLLECTION' | 'GLOBAL',
          resourceScopeId,
          ...(resourceOwnerId ? { resourceOwnerId } : {}),
          now,
        })
        if (decision.allowed && body.entitlementKey === 'content.purchase' &&
            body.resourceScopeType === 'CONTENT' && resourceOwnerId) {
          const currentRights = await enforceCurrentSingleArticleRightsForAccess({
            membershipPool: membershipStore,
            financePool: getW07PaymentWebhookPostgresPool(runtimeEnv),
            w06: runtimeEnv.W06_GOVERNANCE,
            beneficiaryId,
            contentId: resourceScopeId,
            creatorId: resourceOwnerId,
            buyerMarketCode: request.headers.get('X-LuckRead-Resolved-Buyer-Market')?.trim() || '',
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'corr_' + crypto.randomUUID().replaceAll('-', ''),
            requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', ''),
            now,
          })
          if (!currentRights) return json({
            data: { allowed: false, reason: 'GRANT_REQUIRED' },
            requestId: crypto.randomUUID(),
          })
        }
        return json({ data: decision, requestId: crypto.randomUUID() })
      }

      if (new URL(request.url).pathname === '/internal/entitlements/complimentary-grants') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const actorId = requirePrincipal(request)
        const actorLayer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
        if (!['L7', 'L8'].includes(actorLayer)) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
        const requestId = request.headers.get('X-LuckRead-Request-Id')?.trim() || 'req_' + crypto.randomUUID().replaceAll('-', '')
        const value = await readJsonBody(request)
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        const body = value as Record<string, unknown>
        const allowed = new Set(['beneficiaryId', 'creatorId', 'entitlementKey', 'expiresAt', 'reason'])
        if (Object.keys(body).length !== allowed.size || Object.keys(body).some(key => !allowed.has(key)) ||
            typeof body.beneficiaryId !== 'string' || typeof body.creatorId !== 'string' ||
            typeof body.entitlementKey !== 'string' || typeof body.expiresAt !== 'string' ||
            typeof body.reason !== 'string' || !idempotencyKey || idempotencyKey.length > 128) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const result = await createAdminComplimentaryGrant({
          pool: getW07MembershipPostgresPool(runtimeEnv),
          w06: runtimeEnv.W06_GOVERNANCE,
          actorId,
          actorLayer: actorLayer as 'L7' | 'L8',
          beneficiaryId: body.beneficiaryId,
          creatorId: body.creatorId,
          entitlementKey: body.entitlementKey,
          expiresAt: body.expiresAt,
          reason: body.reason,
          idempotencyKey,
          correlationId,
          requestId,
          now: new Date().toISOString(),
        })
        return json({ data: { grantId: result.grantId, sourceType: result.sourceType, status: result.status, effectiveAt: result.effectiveAt, expiresAt: result.expiresAt }, requestId: crypto.randomUUID() }, 201)
      }

      if (new URL(request.url).pathname === '/internal/provider-capability/reviews/submit') {
        if(request.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}})
        await enforceRateLimit(request,runtimeEnv,'write')
        requireTransport(request,'W01')
        if(request.headers.has('Authorization')||request.headers.has('Cookie'))throw new SubscriptionRuntimeError('PERMISSION_DENIED',403)
        const principal=requirePrincipal(request),layer=request.headers.get('X-LuckRead-Principal-Layer')?.trim()??''
        if(!['L7','L8'].includes(layer))throw new SubscriptionRuntimeError('PERMISSION_DENIED',403)
        const input=await readJsonBody(request)
        if(!input||typeof input!=='object'||Array.isArray(input))throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
        const body=input as Record<string,unknown>
        const allowed=new Set(['reviewRequestId','providerId','capabilityType','marketCode','providerReference','evidenceRefs'])
        if(Object.keys(body).length!==allowed.size||Object.keys(body).some(k=>!allowed.has(k))||
          typeof body.reviewRequestId!=='string'||typeof body.providerId!=='string'||
          !['TAX_CALCULATION','TAX_INVOICING','PAYMENT_PROCESSING'].includes(String(body.capabilityType))||
          typeof body.marketCode!=='string'||typeof body.providerReference!=='string'||
          !Array.isArray(body.evidenceRefs))throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
        const w06=runtimeEnv.W06_GOVERNANCE
        if(!w06)throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        const correlation=request.headers.get('X-LuckRead-Correlation-Id')?.trim()||crypto.randomUUID()
        const response=await w06.fetch(new Request('https://luckread-w06.internal/internal/provider-capability-reviews/submit',{
          method:'POST',
          headers:{'content-type':'application/json','X-LuckRead-Caller':'W07','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Principal-User-Id':principal,'X-LuckRead-Principal-Layer':layer,'X-LuckRead-Correlation-Id':correlation,'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-','')},
          body:JSON.stringify(body),
        }))
        const payload:unknown=await response.json().catch(()=>null)
        if(!response.ok){
          const status=response.status===400?400:response.status===403?403:response.status===409?409:503
          throw new SubscriptionRuntimeError(status===400?'VALIDATION_FAILED':status===403?'PERMISSION_DENIED':status===409?'CONFLICT':'SERVICE_UNAVAILABLE',status)
        }
        if(!payload||typeof payload!=='object'||Array.isArray(payload)||(payload as Record<string,unknown>).data===undefined)throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        return json({data:(payload as {data:unknown}).data,requestId:crypto.randomUUID()},response.status)
      }

      if (new URL(request.url).pathname === '/internal/jurisdiction-policy/drafts') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const principal = requirePrincipal(request)
        const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
        if (!['L7', 'L8'].includes(layer)) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        }
        const w06 = runtimeEnv.W06_GOVERNANCE
        if (!w06) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = input as Record<string, unknown>
        const allowedKeys = new Set([
          'marketCode', 'productType', 'transactionType', 'taxCollectionRole',
          'taxClassificationRef', 'consumerPolicyRef', 'sourceReferences',
          'effectiveFrom', 'effectiveUntil',
        ])
        if (Object.keys(body).some((key) => !allowedKeys.has(key)) ||
            Object.keys(body).length !== allowedKeys.size ||
            typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
            typeof body.transactionType !== 'string' || typeof body.taxCollectionRole !== 'string' ||
            typeof body.taxClassificationRef !== 'string' || typeof body.consumerPolicyRef !== 'string' ||
            !Array.isArray(body.sourceReferences) || typeof body.effectiveFrom !== 'string' ||
            !(body.effectiveUntil === null || typeof body.effectiveUntil === 'string')) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const policyIdentityDigest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(principal + '\u0000' + idempotencyKey),
        )
        const policyId = 'jpv_' + Array.from(new Uint8Array(policyIdentityDigest).slice(0, 16),
          (byte) => byte.toString(16).padStart(2, '0')).join('')
        if (!(body.sourceReferences as unknown[]).every((source) => !!source && typeof source === 'object' && !Array.isArray(source))) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const evidenceKinds = new Map<string, string>()
        for (const source of body.sourceReferences as Array<Record<string, unknown>>) {
          const kind = source.sourceType === 'LEGAL_REVIEW' ? 'LEGAL_REVIEW'
            : source.sourceType === 'TAX_REVIEW' ? 'TAX_REVIEW'
            : source.sourceType === 'PROVIDER_CAPABILITY' ? 'PROVIDER_CAPABILITY' : null
          if (kind && typeof source.evidenceRef === 'string' && !evidenceKinds.has(kind)) {
            evidenceKinds.set(kind, source.evidenceRef)
          }
        }
        const providerRefs=(body.sourceReferences as Array<Record<string,unknown>>).filter(source=>source.sourceType==='PROVIDER_CAPABILITY')
        const taxProviderRefs=providerRefs.filter(source=>source.capabilityType==='TAX_CALCULATION')
        const pspProviderRefs=providerRefs.filter(source=>source.capabilityType==='PAYMENT_PROCESSING')
        if(taxProviderRefs.length!==1||pspProviderRefs.length!==1)throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
        const suppliedCorrelationId=request.headers.get('X-LuckRead-Correlation-Id')?.trim()??''
        const correlationId=suppliedCorrelationId.length>0&&suppliedCorrelationId.length<=128&&!/[\u0000-\u001f\u007f]/.test(suppliedCorrelationId)?suppliedCorrelationId:crypto.randomUUID()
        for(const source of providerRefs){
          if(typeof source.providerId!=='string'||typeof source.providerReference!=='string'||typeof source.evidenceRef!=='string'||!/^pcrd_[A-Za-z0-9_-]{12,100}$/.test(source.evidenceRef)||source.jurisdiction!==body.marketCode)throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
          const capabilityVerification=await w06.fetch(new Request('https://luckread-w06.internal/internal/provider-capability-reviews/verify-approved-decision',{
            method:'POST',headers:{'content-type':'application/json','X-LuckRead-Caller':'W07','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Principal-User-Id':'W07','X-LuckRead-Principal-Layer':'L7','X-LuckRead-Correlation-Id':correlationId,'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-','')},
            body:JSON.stringify({providerId:source.providerId,capabilityType:source.capabilityType,marketCode:body.marketCode,providerReference:source.providerReference,decisionId:source.evidenceRef})
          }))
          if(!capabilityVerification.ok)throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
          const capabilityEnvelope:unknown=await capabilityVerification.json().catch(()=>null)
          if(!capabilityEnvelope||typeof capabilityEnvelope!=='object'||Array.isArray(capabilityEnvelope)||(capabilityEnvelope as Record<string,unknown>).verified!==true)throw new SubscriptionRuntimeError('CONFLICT',409)
        }
        const evidenceRefs = Array.from(evidenceKinds, ([kind, reference]) => ({ kind, reference }))
        if (evidenceRefs.length === 0) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        const draftInput = {
          ...body,
          policyId,
          actorUserId: principal,
          requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
          createdAt: new Date().toISOString(),
        } as CreateJurisdictionPolicyDraftInput
        const policy = await createJurisdictionPolicyDraftPostgres(
          getW07PaymentWebhookPostgresPool(runtimeEnv),
          draftInput,
        )
        const reviewRequestId = 'jpr_' + policyId.slice(4)
        const reviewResponse = await w06.fetch(new Request(
          'https://luckread-w06.internal/internal/jurisdiction-policy-reviews/submit',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-LuckRead-Caller': 'W07',
              'X-LuckRead-Transport-Version': '1.0',
              'X-LuckRead-Principal-User-Id': principal,
              'X-LuckRead-Principal-Layer': layer,
              'X-LuckRead-Correlation-Id': correlationId,
              'X-LuckRead-Request-Id': draftInput.requestId,
            },
            body: JSON.stringify({
              policyId: policy.policyId,
              policyVersion: policy.policyVersion,
              marketCode: policy.marketCode,
              productType: policy.productType,
              transactionType: policy.transactionType,
              policyHash: policy.policyHash,
              reviewRequestId,
              evidenceRefs,
            }),
          },
        ))
        if (!reviewResponse.ok) {
          if (reviewResponse.status === 400) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
          if (reviewResponse.status === 403) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
          if (reviewResponse.status === 409) throw new SubscriptionRuntimeError('CONFLICT', 409)
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const reviewEnvelope: unknown = await reviewResponse.json().catch(() => null)
        if (!reviewEnvelope || typeof reviewEnvelope !== 'object' || Array.isArray(reviewEnvelope) ||
            !(reviewEnvelope as Record<string, unknown>).data) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        return json({
          data: { policy, review: (reviewEnvelope as { data: unknown }).data },
          requestId: draftInput.requestId,
        }, policy.replayed ? 200 : 201)
      }

      if (new URL(request.url).pathname === '/internal/jurisdiction-policy/review-approvals/consume') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'write')
        requireTransport(request, 'W01')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const principal = requirePrincipal(request)
        const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
        if (!['L7', 'L8'].includes(layer)) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED', 428)
        }
        const w06 = runtimeEnv.W06_GOVERNANCE
        if (!w06) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const body = input as Record<string, unknown>
        const allowedKeys = new Set([
          'policyId', 'policyVersion', 'marketCode', 'productType',
          'transactionType', 'policyHash', 'decisionId',
        ])
        if (Object.keys(body).some((key) => !allowedKeys.has(key)) ||
            Object.keys(body).length !== allowedKeys.size ||
            typeof body.policyId !== 'string' ||
            typeof body.policyVersion !== 'number' || !Number.isSafeInteger(body.policyVersion) ||
            typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
            typeof body.transactionType !== 'string' || typeof body.policyHash !== 'string' ||
            typeof body.decisionId !== 'string') {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const suppliedCorrelationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
        const correlationId = suppliedCorrelationId.length > 0 && suppliedCorrelationId.length <= 128 &&
          !/[\u0000-\u001f\u007f]/.test(suppliedCorrelationId) ? suppliedCorrelationId : crypto.randomUUID()
        const requestId = 'req_' + crypto.randomUUID().replaceAll('-', '')
        const verification = await w06.fetch(new Request(
          'https://luckread-w06.internal/internal/jurisdiction-policy-reviews/verify-approved-decision',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-LuckRead-Caller': 'W07',
              'X-LuckRead-Transport-Version': '1.0',
              'X-LuckRead-Principal-User-Id': 'W07',
              'X-LuckRead-Principal-Layer': 'L7',
              'X-LuckRead-Correlation-Id': correlationId,
              'X-LuckRead-Request-Id': requestId,
            },
            body: JSON.stringify({
              policyId: body.policyId,
              policyVersion: body.policyVersion,
              marketCode: body.marketCode,
              productType: body.productType,
              transactionType: body.transactionType,
              policyHash: body.policyHash,
              decisionId: body.decisionId,
            }),
          },
        ))
        if (!verification.ok) {
          if (verification.status === 400) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
          if (verification.status === 403) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const verificationEnvelope: unknown = await verification.json().catch(() => null)
        if (!verificationEnvelope || typeof verificationEnvelope !== 'object' ||
            Array.isArray(verificationEnvelope) ||
            (verificationEnvelope as Record<string, unknown>).verified !== true) {
          throw new SubscriptionRuntimeError('CONFLICT', 409)
        }
        const financePool = getW07PaymentWebhookPostgresPool(runtimeEnv)
        const policyEvidence = await financePool.query<{ source_references: unknown; tax_calculation_provider_ref: string; psp_route_policy_ref: string }>(
          'SELECT source_references,tax_calculation_provider_ref,psp_route_policy_ref FROM jurisdiction_policy_versions WHERE policy_id=$1 AND market_code=$2 AND product_type=$3 AND transaction_type=$4 AND policy_version=$5 AND policy_hash=$6',
          [body.policyId,body.marketCode,body.productType,body.transactionType,body.policyVersion,body.policyHash],
        )
        const storedSources = policyEvidence.rows[0]?.source_references
        const sources = typeof storedSources === 'string' ? JSON.parse(storedSources) : storedSources
        if (!Array.isArray(sources) || policyEvidence.rows.length !== 1) throw new SubscriptionRuntimeError('CONFLICT',409)
        const capabilitySources = sources.filter((source: Record<string, unknown>) => source.sourceType === 'PROVIDER_CAPABILITY') as Array<Record<string, unknown>>
        if (capabilitySources.length !== 2) throw new SubscriptionRuntimeError('CONFLICT',409)
        const providerCapabilityDecisionRefs = capabilitySources.map((source) => ({
          capabilityType: source.capabilityType as 'TAX_CALCULATION'|'PAYMENT_PROCESSING',
          providerId: String(source.providerId), providerReference: String(source.providerReference), decisionId: String(source.evidenceRef),
        }))
        for (const capability of providerCapabilityDecisionRefs) {
          const capabilityResponse = await w06.fetch(new Request('https://luckread-w06.internal/internal/provider-capability-reviews/verify-approved-decision', {
            method:'POST', headers:{'content-type':'application/json','X-LuckRead-Caller':'W07','X-LuckRead-Transport-Version':'1.0','X-LuckRead-Principal-User-Id':'W07','X-LuckRead-Principal-Layer':'L7','X-LuckRead-Correlation-Id':correlationId,'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-','')},
            body:JSON.stringify({providerId:capability.providerId,capabilityType:capability.capabilityType,marketCode:body.marketCode,providerReference:capability.providerReference,decisionId:capability.decisionId}),
          }))
          if (!capabilityResponse.ok) throw new SubscriptionRuntimeError(capabilityResponse.status===400?'VALIDATION_FAILED':capabilityResponse.status===403?'PERMISSION_DENIED':'SERVICE_UNAVAILABLE',capabilityResponse.status===400?400:capabilityResponse.status===403?403:503)
          const capabilityEnvelope: unknown = await capabilityResponse.json().catch(()=>null)
          if (!capabilityEnvelope || typeof capabilityEnvelope !== 'object' || Array.isArray(capabilityEnvelope) || (capabilityEnvelope as Record<string,unknown>).verified !== true) throw new SubscriptionRuntimeError('CONFLICT',409)
        }
        const result = await consumeJurisdictionPolicyReviewApprovalPostgres(
          financePool,
          {
            policyId: body.policyId,
            policyVersion: body.policyVersion,
            marketCode: body.marketCode,
            productType: body.productType as CreateJurisdictionPolicyDraftInput['productType'],
            transactionType: body.transactionType as CreateJurisdictionPolicyDraftInput['transactionType'],
            policyHash: body.policyHash,
            decisionId: body.decisionId,
            actorUserId: principal,
            requestId,
            correlationId,
            idempotencyKey,
            now: new Date().toISOString(),
            providerCapabilityDecisionRefs,
          },
        )
        return json({ data: result, requestId }, result.replayed ? 200 : 201)
      }

      await enforceRateLimit(request, runtimeEnv)
      requireTransport(request)
      const principal = requirePrincipal(request)
      requireLayer(request)
      const paymentMethodPath = new URL(request.url).pathname
      if (request.method === 'POST' && paymentMethodPath === '/merchant/onboarding') {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const input = await readJsonBody(request)
        const result = await createMerchantOnboardingPostgres(
          getW07PaymentWebhookPostgresPool(runtimeEnv),
          {
            creatorId,
            requestedByUserId: principal,
            idempotencyKey,
            input,
            now: new Date().toISOString(),
          },
        )
        return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
      }
      const merchantMarketsMatch = /^\/merchant\/(mrc_[A-Za-z0-9]{26})\/markets$/.exec(paymentMethodPath)
      const merchantMarketQualificationMatch = /^\/merchant\/(mrc_[A-Za-z0-9]{26})\/markets\/([A-Z]{2}(?:-[A-Z0-9]{1,8})?)\/qualification$/.exec(paymentMethodPath)
      if (request.method === 'POST' && merchantMarketQualificationMatch) {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) throw new SubscriptionRuntimeError('PRECONDITION_REQUIRED',428)
        const input = await readJsonBody(request)
        const applicantUserId = principal
        const w06 = runtimeEnv.W06_GOVERNANCE
        if (!w06) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        const result = await submitCreatorMarketQualificationPostgres(
          getW07PaymentWebhookPostgresPool(runtimeEnv),
          { creatorId, merchantId:merchantMarketQualificationMatch[1]!, marketCode:merchantMarketQualificationMatch[2]!, applicantUserId, idempotencyKey, input },
          async (review) => {
            const response = await w06.fetch(new Request('https://luckread-w06.internal/internal/merchant-market-reviews/submit',{
              method:'POST',
              headers:{
                'content-type':'application/json','Idempotency-Key':idempotencyKey,
                'X-LuckRead-Caller':'W07','X-LuckRead-Transport-Version':'1.0',
                'X-LuckRead-Principal-User-Id':applicantUserId,
                'X-LuckRead-Principal-Layer':request.headers.get('X-LuckRead-Principal-Layer')?.trim()||'',
                'X-LuckRead-Correlation-Id':request.headers.get('X-LuckRead-Correlation-Id')?.trim()||crypto.randomUUID(),
                'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-',''),
              },
              body:JSON.stringify(review),
            }))
            if(!response.ok) {
              if(response.status===409) throw new SubscriptionRuntimeError('CONFLICT',409)
              if(response.status===400) throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
              if(response.status===403) throw new SubscriptionRuntimeError('PERMISSION_DENIED',403)
              throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
            }
            const payload:unknown=await response.json().catch(()=>null)
            if(!payload||typeof payload!=='object'||Array.isArray(payload)||!(payload as Record<string,unknown>).data)
              throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
            return (payload as {data:unknown}).data
          },
        )
        return json({data:result,requestId:crypto.randomUUID()},result&&typeof result==='object'&&'replayed' in result&&result.replayed===true?200:201)
      }
      if (request.method === 'GET' && merchantMarketsMatch) {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const result = await listCreatorMarketsPostgres(
          getW07PaymentWebhookPostgresPool(runtimeEnv),
          creatorId,
          merchantMarketsMatch[1]!,
        )
        return json({ data: result, requestId: crypto.randomUUID() })
      }
      if (request.method === 'PUT' && merchantMarketsMatch) {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const input = await readJsonBody(request)
        const result = await declareCreatorMarketsPostgres(
          getW07PaymentWebhookPostgresPool(runtimeEnv),
          {
            creatorId,
            merchantId: merchantMarketsMatch[1]!,
            requestedByUserId: principal,
            idempotencyKey,
            input,
            now: new Date().toISOString(),
          },
        )
        return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
      }
      if (request.method === 'GET' && paymentMethodPath === '/payment-methods') {
        const docs = await listOwnedSavedPaymentMethods(
          runtimeEnv, principal, requirePaymentMethodReadStore(runtimeEnv),
        )
        return json({ data: { docs }, requestId: crypto.randomUUID() })
      }
      const paymentMethodMatch = /^\/payment-methods\/(spm_[A-Za-z0-9]{26})$/.exec(paymentMethodPath)
      if (request.method === 'DELETE' && paymentMethodMatch) {
        if (request.body !== null) {
          await request.body.cancel().catch((): void => undefined)
          throw new PaymentMethodRuntimeError('VALIDATION_FAILED', 400)
        }
        const result = await revokeOwnedSavedPaymentMethod(
          runtimeEnv, principal, paymentMethodMatch[1], request.headers.get('Idempotency-Key'),
          requirePaymentMethodReadStore(runtimeEnv),
        )
        return json({ data: result, requestId: crypto.randomUUID() }, result.status === 'REMOVED' ? 200 : 202)
      }

      const paymentIntentResponse = await handleCommercePaymentIntentRequest(request, principal, runtimeEnv)
      if (paymentIntentResponse) return paymentIntentResponse
      const billingReadResponse = await handleCommerceBillingReadRequest(request, principal, runtimeEnv)
      if (billingReadResponse) return billingReadResponse
      const refundResponse = await handleCommerceRefundRequest(request, principal, runtimeEnv)
      if (refundResponse) return refundResponse
      let resolvedTrialMarketAdmission: Record<string, unknown> | null = null
      const getResolvedTrialMarketAdmission = (): Record<string, unknown> | null => resolvedTrialMarketAdmission
      const orderDependencies = {
        resolveMarketAdmission: async (input: unknown) => {
          // W01 strips client-supplied copies of this header. Membership forwards
          // the validated buyer declaration; article sales forward only the market
          // resolved from trusted Cloudflare edge geolocation over the service binding.
          const marketCode = request.headers.get('X-LuckRead-Resolved-Buyer-Market')?.trim() ?? ''
          if (!isCatalogMarketCode(marketCode)) {
            throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          }
          const membershipPool = getW07MembershipPostgresPool(runtimeEnv)
          const financePool = getW07PaymentWebhookPostgresPool(runtimeEnv)
          if (!membershipPool || !financePool) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          let resolved = await resolveCommerceOrderItems(membershipPool, financePool, input, marketCode)
          if (resolved.items.length !== 1) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
          let snapshot: unknown
          try { snapshot = JSON.parse(resolved.items[0]!.itemSnapshotJson) as unknown }
          catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500) }
          if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
              typeof (snapshot as Record<string, unknown>).creatorId !== 'string') {
            throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
          }
          // Merchant/Seller and market-admission tables are owned by the D1-04
          // finance domain, not the D1-01 membership-plan database.
          const w06=runtimeEnv.W06_GOVERNANCE
          if(!w06) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
          const commercialSnapshot = snapshot as Record<string, unknown>
          if (commercialSnapshot.sourceType === 'SINGLE_CONTENT_PURCHASE') {
            const contentVersion = Number(commercialSnapshot.contentVersion)
            if (typeof commercialSnapshot.contentId !== 'string' ||
                !Number.isSafeInteger(contentVersion) || contentVersion < 1 ||
                typeof commercialSnapshot.rightsDecisionId !== 'string' ||
                !Number.isSafeInteger(commercialSnapshot.rightsDecisionVersion) ||
                typeof commercialSnapshot.creatorId !== 'string' ||
                !Array.isArray(commercialSnapshot.territoryCodes) ||
                !commercialSnapshot.territoryCodes.includes(marketCode) && !commercialSnapshot.territoryCodes.includes(marketCode.split('-')[0]) && !commercialSnapshot.territoryCodes.includes('WORLDWIDE')) {
              throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
            }
            const rightsResponse = await w06.fetch(new Request(
              'https://luckread-w06.internal/internal/rights-commercial-licenses/verify',
              {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'X-LuckRead-Caller': 'W07',
                  'X-LuckRead-Transport-Version': '1.0',
                  'X-LuckRead-Principal-User-Id': 'W07',
                  'X-LuckRead-Correlation-Id': request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID(),
                  'X-LuckRead-Request-Id': 'req_' + crypto.randomUUID().replaceAll('-', ''),
                },
                body: JSON.stringify({
                  workRef: commercialSnapshot.contentId,
                  contentVersion,
                  licensorRef: commercialSnapshot.creatorId,
                  territoryCode: marketCode,
                }),
              },
            ))
            if (!rightsResponse.ok) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
            const rightsEnvelope: unknown = await rightsResponse.json().catch(() => null)
            const rightsData = rightsEnvelope && typeof rightsEnvelope === 'object' && !Array.isArray(rightsEnvelope)
              ? (rightsEnvelope as Record<string, unknown>).data : null
            if (!rightsData || typeof rightsData !== 'object' || Array.isArray(rightsData)) {
              throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
            }
            const currentRights = rightsData as Record<string, unknown>
            if (currentRights.verified !== true ||
                currentRights.decisionId !== commercialSnapshot.rightsDecisionId ||
                currentRights.requestVersion !== commercialSnapshot.rightsDecisionVersion ||
                currentRights.workRef !== commercialSnapshot.contentId ||
                currentRights.contentVersion !== contentVersion ||
                currentRights.licensorRef !== commercialSnapshot.creatorId ||
                currentRights.useCase !== 'SINGLE_ARTICLE_SALE' ||
                currentRights.territoryCode !== marketCode) {
              throw new SubscriptionRuntimeError('INVALID_STATE', 409)
            }
            if (typeof commercialSnapshot.ipId !== 'string' || !Array.isArray(commercialSnapshot.ipAuthoritySnapshots)) {
              throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
            }
            const authorityEntry = commercialSnapshot.ipAuthoritySnapshots.find((entry: unknown) => {
              if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
              const value = entry as Record<string, unknown>
              return value.territory === marketCode || value.territory === marketCode.split('-')[0] || value.territory === 'WORLDWIDE'
            })
            if (!authorityEntry || typeof authorityEntry !== 'object' || Array.isArray(authorityEntry) ||
                typeof (authorityEntry as Record<string, unknown>).territory !== 'string') {
              throw new SubscriptionRuntimeError('INVALID_STATE', 409)
            }
            const authorityTerritory = String((authorityEntry as Record<string, unknown>).territory)
            const authorityVerifiedAt = new Date().toISOString()
            let confirmedIpAuthority: Awaited<ReturnType<typeof fetchPay007D20CommercialSnapshot>>
            try {
              confirmedIpAuthority = await fetchPay007D20CommercialSnapshot(w06, {
                ipId: commercialSnapshot.ipId,
                creatorId: commercialSnapshot.creatorId,
                territory: authorityTerritory,
                at: authorityVerifiedAt,
                correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID(),
              })
            } catch (error) {
              if (error instanceof Pay007D20CommercialAuthorityError && error.code === 'SERVICE_UNAVAILABLE') {
                throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              }
              throw new SubscriptionRuntimeError('INVALID_STATE', 409)
            }
            const updatedAuthoritySnapshots = commercialSnapshot.ipAuthoritySnapshots.map((entry: unknown) => {
              if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
              const value = entry as Record<string, unknown>
              return value.territory === authorityTerritory ? { ...value, snapshot: confirmedIpAuthority } : value
            })
            const confirmedSnapshot = {
              ...commercialSnapshot,
              ipAuthoritySnapshots: updatedAuthoritySnapshots,
              ipAuthorityConfirmation: {
                buyerTerritory: marketCode,
                authorityTerritory,
                verifiedAt: authorityVerifiedAt,
                ipVersion: confirmedIpAuthority.ip.version,
                licenseId: confirmedIpAuthority.license?.licenseId ?? null,
                licenseVersion: confirmedIpAuthority.license?.version ?? null,
              },
            }
            const confirmedItemSnapshotJson = JSON.stringify(confirmedSnapshot)
            if (new TextEncoder().encode(confirmedItemSnapshotJson).byteLength > 65_536) {
              throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
            }
            resolved = {
              ...resolved,
              items: resolved.items.map((item, index) => index === 0 ? { ...item, itemSnapshotJson: confirmedItemSnapshotJson } : item),
            }
          }
          const admission = await resolveActiveCreatorMarketAdmission(
            financePool,
            (snapshot as { creatorId: string }).creatorId,
            marketCode,
            async (admission) => {
              const response=await w06.fetch(new Request('https://luckread-w06.internal/internal/merchant-market-reviews/verify-approved-decision',{
                method:'POST',
                headers:{
                  'content-type':'application/json',
                  'X-LuckRead-Caller':'W07',
                  'X-LuckRead-Transport-Version':'1.0',
                  'X-LuckRead-Principal-User-Id':'W07',
                  'X-LuckRead-Correlation-Id':request.headers.get('X-LuckRead-Correlation-Id')?.trim()||crypto.randomUUID(),
                  'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-',''),
                },
                body:JSON.stringify(admission),
              }))
              if(!response.ok) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
              const payload:unknown=await response.json().catch(()=>null)
              return !!payload&&typeof payload==='object'&&!Array.isArray(payload)&&
                (payload as Record<string,unknown>).verified===true
            },
            async (capability) => {
              const response=await w06.fetch(new Request('https://luckread-w06.internal/internal/provider-capability-reviews/verify-approved-decision',{
                method:'POST',
                headers:{
                  'content-type':'application/json',
                  'X-LuckRead-Caller':'W07',
                  'X-LuckRead-Transport-Version':'1.0',
                  'X-LuckRead-Principal-User-Id':'W07',
                  'X-LuckRead-Principal-Layer':'L7',
                  'X-LuckRead-Correlation-Id':request.headers.get('X-LuckRead-Correlation-Id')?.trim()||crypto.randomUUID(),
                  'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-',''),
                },
                body:JSON.stringify(capability),
              }))
              if(!response.ok)throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
              const payload:unknown=await response.json().catch(()=>null)
              return !!payload&&typeof payload==='object'&&!Array.isArray(payload)&&
                (payload as Record<string,unknown>).verified===true
            },
            async (policy) => {
              const response=await w06.fetch(new Request('https://luckread-w06.internal/internal/jurisdiction-policy-reviews/verify-approved-decision',{
                method:'POST',
                headers:{
                  'content-type':'application/json',
                  'X-LuckRead-Caller':'W07',
                  'X-LuckRead-Transport-Version':'1.0',
                  'X-LuckRead-Principal-User-Id':'W07',
                  'X-LuckRead-Principal-Layer':'L7',
                  'X-LuckRead-Correlation-Id':request.headers.get('X-LuckRead-Correlation-Id')?.trim()||crypto.randomUUID(),
                  'X-LuckRead-Request-Id':'req_'+crypto.randomUUID().replaceAll('-',''),
                },
                body:JSON.stringify(policy),
              }))
              if(!response.ok)throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
              const payload:unknown=await response.json().catch(()=>null)
              return !!payload&&typeof payload==='object'&&!Array.isArray(payload)&&
                (payload as Record<string,unknown>).verified===true
            },
            commercialSnapshot.sourceType === 'SINGLE_CONTENT_PURCHASE' ? 'PAID_ARTICLE' : undefined,
          )
          const isTrialMarketAdmission = new URL(request.url).pathname === '/memberships/subscriptions/trial/terms' ||
            new URL(request.url).pathname === '/memberships/subscriptions/trial'
          if (isTrialMarketAdmission && request.headers.get('X-LuckRead-Caller') !== 'W01') {
            throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
          }
          const buyerMarketEvidence = commercialSnapshot.sourceType === 'SINGLE_CONTENT_PURCHASE' || isTrialMarketAdmission
            ? { buyerMarketResolution: {
                marketCode, evidenceType: 'EDGE_GEOLOCATION' as const,
                evidenceStatus: 'SERVER_RESOLVED' as const, resolvedAt: new Date().toISOString(),
              } }
            : { buyerMarketDeclaration: {
                marketCode, evidenceType: 'BUYER_DECLARATION' as const,
                evidenceStatus: 'DECLARED_UNVERIFIED' as const, resolvedAt: new Date().toISOString(),
              } }
          const resolvedAdmission = { ...admission, ...buyerMarketEvidence, resolvedItems: resolved }
          resolvedTrialMarketAdmission = resolvedAdmission as unknown as Record<string, unknown>
          return resolvedAdmission
        },
        ...(isDemoPricingEnabled(runtimeEnv.COMMERCE_PRICING_MODE, runtimeEnv.HYPERSWITCH_ENVIRONMENT)
          ? { resolvePricing: (input: unknown, marketAdmission: { resolvedItems?: ResolvedCommerceOrderItems }, lineDiscountsMinor?: readonly number[]) => {
              if (!marketAdmission.resolvedItems) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              return resolveDemoCommercePricing(runtimeEnv, input, {
                resolvedItems: marketAdmission.resolvedItems,
                ...(lineDiscountsMinor ? { lineDiscountsMinor } : {}),
              })
            } }
          : {}),
      }
      const marketEligibilityResponse = await handleCommerceMarketEligibilityRequest(request, orderDependencies)
      if (marketEligibilityResponse) return marketEligibilityResponse
      const couponManagementResponse = await handleCouponManagementRequest(request, principal, runtimeEnv)
      if (couponManagementResponse) return couponManagementResponse
      if (new URL(request.url).pathname === '/wallets' || new URL(request.url).pathname.startsWith('/wallets/')) {
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W01')
        const walletPrincipal = requirePrincipal(request)
        requireLayer(request)
        const walletResponse = await handleWalletReadRequest(request, walletPrincipal, getW07PaymentWebhookPostgresPool(runtimeEnv))
        if (walletResponse) return walletResponse
      }
      const commerceOrderResponse = await handleCommerceOrderRequest(request, principal, runtimeEnv, orderDependencies)
      if (commerceOrderResponse) return commerceOrderResponse
      const pathname = new URL(request.url).pathname
      if (request.method === 'POST' && pathname === '/memberships/subscriptions/trial/terms') {
        requireLayer(request)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 2 ||
            typeof (input as Record<string, unknown>).planId !== 'string' ||
            typeof (input as Record<string, unknown>).buyerMarketCode !== 'string') {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const planId = (input as { planId: string }).planId
        const buyerMarketCode = (input as { buyerMarketCode: string }).buyerMarketCode
        const marketUrl = new URL('https://w07.internal/commerce/market-eligibility')
        marketUrl.searchParams.set('planId', planId)
        const marketResponse = await handleCommerceMarketEligibilityRequest(
          new Request(marketUrl, {
            method: 'GET',
            headers: { 'X-LuckRead-Resolved-Buyer-Market': buyerMarketCode },
          }),
          orderDependencies,
        )
        if (!marketResponse || !marketResponse.ok) {
          if (marketResponse) return marketResponse
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const marketPayload: unknown = await marketResponse.json().catch(() => null)
        if (!marketPayload || typeof marketPayload !== 'object' || Array.isArray(marketPayload) ||
            !('data' in marketPayload) || !(marketPayload as { data?: unknown }).data ||
            typeof (marketPayload as { data: Record<string, unknown> }).data !== 'object') {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const marketData = (marketPayload as { data: Record<string, unknown> }).data
        const marketAdmissionForTrial = getResolvedTrialMarketAdmission()
        const marketResolution = marketAdmissionForTrial?.buyerMarketResolution
        if (marketData.eligible !== true || marketData.marketCode !== buyerMarketCode ||
            !marketAdmissionForTrial || !marketResolution || typeof marketResolution !== 'object' || Array.isArray(marketResolution) ||
            (marketResolution as Record<string, unknown>).evidenceStatus !== 'SERVER_RESOLVED' ||
            (marketResolution as Record<string, unknown>).marketCode !== buyerMarketCode) {
          throw new SubscriptionRuntimeError('PRECONDITION_FAILED', 412)
        }
        const terms = await createTrialTermsPostgres(
          getW07MembershipPostgresPool(runtimeEnv), principal, {
            planId, buyerMarketCode, marketAdmission: marketAdmissionForTrial, buyerMarketEvidence: marketResolution,
          },
          request.headers.get('Idempotency-Key'),
          {
            W06_GOVERNANCE: runtimeEnv.W06_GOVERNANCE,
            requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || ('corr_' + crypto.randomUUID().replaceAll('-', '')),
          },
        )
        return json({ data: terms, requestId: crypto.randomUUID() }, terms.replayed ? 200 : 201)
      }
      if (request.method === 'POST' && pathname === '/memberships/subscriptions/trial') {
        requireLayer(request)
        const idempotencyKey = request.headers.get('Idempotency-Key')
        const membershipPool = getW07MembershipPostgresPool(runtimeEnv)
        const consentInput = await readJsonBody(request)
        if (!consentInput || typeof consentInput !== 'object' || Array.isArray(consentInput) ||
            Object.keys(consentInput as Record<string, unknown>).length !== 4) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const consentBody = consentInput as Record<string, unknown>
        if (typeof consentBody.planId !== 'string' || typeof consentBody.consentId !== 'string' ||
            typeof consentBody.termsHash !== 'string' || consentBody.acceptAutoConversion !== true) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const consent = await acceptTrialTermsPostgres(
          membershipPool, principal, consentInput, idempotencyKey,
          {
            requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || ('corr_' + crypto.randomUUID().replaceAll('-', '')),
          },
        )
        const existingTrial = await membershipPool.query(
          'SELECT status FROM membership_subscriptions WHERE subscription_id = $1 AND subscriber_id = $2 LIMIT 1',
          [consent.subscriptionId, principal],
        )
        if (!existingTrial.rows[0] || (existingTrial.rows[0] as { status?: unknown }).status === 'PENDING') {
          const marketSnapshot = await membershipPool.query(
            `SELECT buyer_market_code FROM membership_trial_consent_snapshots
             WHERE consent_id = $1 AND subscriber_id = $2 AND plan_id = $3 AND terms_hash = $4
             LIMIT 1`,
            [consentBody.consentId, principal, consentBody.planId, consentBody.termsHash],
          )
          const buyerMarketCode = String((marketSnapshot.rows[0] as { buyer_market_code?: unknown } | undefined)?.buyer_market_code ?? '')
          if (!buyerMarketCode) throw new SubscriptionRuntimeError('CONFLICT', 409)
          const marketUrl = new URL('https://w07.internal/commerce/market-eligibility')
          marketUrl.searchParams.set('planId', String(consentBody.planId))
          const marketResponse = await handleCommerceMarketEligibilityRequest(
            new Request(marketUrl, {
              method: 'GET',
              headers: { 'X-LuckRead-Resolved-Buyer-Market': buyerMarketCode },
            }),
            orderDependencies,
          )
          if (!marketResponse || !marketResponse.ok) {
            if (marketResponse) return marketResponse
            throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          }
          const marketPayload: unknown = await marketResponse.json().catch(() => null)
          if (!marketPayload || typeof marketPayload !== 'object' || Array.isArray(marketPayload) ||
              !('data' in marketPayload) || !(marketPayload as { data?: unknown }).data ||
              typeof (marketPayload as { data: Record<string, unknown> }).data !== 'object') {
            throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
          }
          const marketData = (marketPayload as { data: Record<string, unknown> }).data
          const marketAdmissionForTrial = getResolvedTrialMarketAdmission()
          const marketResolution = marketAdmissionForTrial?.buyerMarketResolution
          if (marketData.eligible !== true || marketData.marketCode !== buyerMarketCode ||
              !marketAdmissionForTrial || !marketResolution || typeof marketResolution !== 'object' || Array.isArray(marketResolution) ||
              (marketResolution as Record<string, unknown>).evidenceStatus !== 'SERVER_RESOLVED' ||
              (marketResolution as Record<string, unknown>).marketCode !== buyerMarketCode) {
            throw new SubscriptionRuntimeError('PRECONDITION_FAILED', 412)
          }
        }
        const result = await startSubscriptionTrialPostgres(
          runtimeEnv, membershipPool, principal, { planId: consent.planId }, idempotencyKey,
          {
            expectedPlanVersion: consent.planVersion,
            consent: {
              consentId: consent.consentId, termsHash: consent.termsHash, buyerMarketCode: consent.buyerMarketCode,
              acceptanceId: consent.acceptanceId, w06AuditEventId: consent.w06AuditEventId,
              acceptedAt: consent.acceptedAt, trialStartedAt: consent.trialStartedAt, trialEndsAt: consent.trialEndsAt,
              requestId: consent.requestId, correlationId: consent.correlationId,
            },
          },
        )
        return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201, result.etag)
      }
      const operation = toOperation(request.method, parseSegments(pathname))

      if (operation?.operation === 'subscriptionLifecycle') {
        requireLayer(request)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input as Record<string, unknown>).length !== 0) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        let financeStore: ReturnType<typeof getW07RenewalCycleStore>
        try {
          financeStore = getW07RenewalCycleStore(runtimeEnv)
        } catch {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
        }
        const result = await transitionSubscriptionLifecycle(
          getW07MembershipPostgresPool(runtimeEnv),
          financeStore,
          {
            action: operation.action,
            subscriptionId: operation.subscriptionId,
            subscriberId: principal,
            idempotencyKey: request.headers.get('Idempotency-Key'),
            ifMatch: request.headers.get('If-Match'),
          },
        )
        return json({ data: result.data, requestId: crypto.randomUUID() }, result.status, result.data.etag)
      }
      if (operation?.operation === 'planChangePreview') {
        const targetPlanId = new URL(request.url).searchParams.get('targetPlanId')
        if (!targetPlanId) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        const result = await previewSubscriptionPlanChange(
          getScheduledPlanChangeStore(runtimeEnv), principal, operation.subscriptionId, targetPlanId,
        )
        return json({ data: result, requestId: crypto.randomUUID() }, 200, result.etag)
      }
      if (operation?.operation === 'planDowngradeSchedule') {
        requireLayer(request)
        const scheduled = await scheduleSubscriptionPlanDowngrade(
          runtimeEnv,
          principal,
          operation.subscriptionId,
          await readJsonBody(request),
          request.headers.get('Idempotency-Key'),
          request.headers.get('If-Match'),
        )
        return json({ data: scheduled, requestId: crypto.randomUUID() }, scheduled.replayed ? 200 : 201)
      }
      if (operation?.operation === 'planBillingIntervalSchedule') {
        requireLayer(request)
        const scheduled = await scheduleSubscriptionBillingIntervalChange(
          runtimeEnv,
          principal,
          operation.subscriptionId,
          await readJsonBody(request),
          request.headers.get('Idempotency-Key'),
          request.headers.get('If-Match'),
        )
        return json({ data: scheduled, requestId: crypto.randomUUID() }, scheduled.replayed ? 200 : 201)
      }
      if (operation?.operation === 'planUpgradeCheckout') {
        requireLayer(request)
        const checkout = await createSubscriptionPlanUpgradeCheckout(
          runtimeEnv,
          principal,
          operation.subscriptionId,
          await readJsonBody(request),
          request.headers.get('Idempotency-Key'),
          request.headers.get('If-Match'),
          {
            resolvePricing: async ({ preview, attempt }) => {
              const membershipPool = getW07MembershipPostgresPool(runtimeEnv)
              const financePool = getW07PaymentWebhookPostgresPool(runtimeEnv)
              if (!membershipPool || !financePool) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              const resolved = await resolveCommerceOrderItems(membershipPool, financePool, {
                items: [{ itemRef: preview.targetPlan.planId, quantity: 1 }],
              })
              const item = resolved.items[0]
              if (!item || resolved.items.length !== 1 ||
                  item.itemRef !== attempt.targetPlanId ||
                  item.itemVersion !== String(attempt.targetPlanVersion) ||
                  item.unitAmountMinor !== preview.targetPlan.priceMinor ||
                  item.currency !== preview.currency ||
                  !Number.isSafeInteger(preview.prorationBaseMinor) ||
                  preview.prorationBaseMinor <= 0 ||
                  preview.prorationBaseMinor > preview.targetPlan.priceMinor) {
                throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              }
              let rawSnapshot: unknown
              try {
                rawSnapshot = JSON.parse(item.itemSnapshotJson) as unknown
              } catch {
                throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              }
              if (!rawSnapshot || typeof rawSnapshot !== 'object' || Array.isArray(rawSnapshot)) {
                throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
              }
              const itemSnapshotJson = JSON.stringify({
                ...(rawSnapshot as Record<string, unknown>),
                chargedAmountMinor: preview.prorationBaseMinor,
                subscriptionChange: {
                  kind: 'PLAN_UPGRADE',
                  attemptId: attempt.attemptId,
                  subscriberId: attempt.subscriberId,
                  subscriptionId: attempt.subscriptionId,
                  expectedSubscriptionVersion: attempt.expectedSubscriptionVersion,
                  expectedPlanId: attempt.expectedPlanId,
                  expectedPlanVersion: attempt.expectedPlanVersion,
                  targetPlanId: attempt.targetPlanId,
                  targetPlanVersion: attempt.targetPlanVersion,
                  currentPeriodStart: attempt.currentPeriodStart,
                  currentPeriodEnd: attempt.currentPeriodEnd,
                  expiresAt: attempt.expiresAt,
                },
              })
              if (new TextEncoder().encode(itemSnapshotJson).byteLength > 65_536) {
                throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
              }
              const adjusted = {
                currency: resolved.currency,
                items: [{
                  ...item,
                  unitAmountMinor: preview.prorationBaseMinor,
                  itemSnapshotJson,
                }],
              }
              if (isDemoPricingEnabled(runtimeEnv.COMMERCE_PRICING_MODE, runtimeEnv.HYPERSWITCH_ENVIRONMENT)) {
                if (runtimeEnv.COMMERCE_DEMO_TAX_PROVIDER === 'synthetic') {
                  return applyDemoTaxPricing(adjusted)
                }
                if (runtimeEnv.COMMERCE_DEMO_TAX_PROVIDER === 'taxjar-sandbox') {
                  try {
                    return await applyTaxJarSandboxPricing(adjusted, {
                      apiKey: runtimeEnv.TAXJAR_SANDBOX_API_KEY,
                      fromAddress: {
                        street: runtimeEnv.TAXJAR_DEMO_FROM_STREET ?? '',
                        city: runtimeEnv.TAXJAR_DEMO_FROM_CITY ?? '',
                        state: runtimeEnv.TAXJAR_DEMO_FROM_STATE ?? '',
                        zip: runtimeEnv.TAXJAR_DEMO_FROM_ZIP ?? '',
                      },
                      toAddress: {
                        street: runtimeEnv.TAXJAR_DEMO_TO_STREET ?? '',
                        city: runtimeEnv.TAXJAR_DEMO_TO_CITY ?? '',
                        state: runtimeEnv.TAXJAR_DEMO_TO_STATE ?? '',
                        zip: runtimeEnv.TAXJAR_DEMO_TO_ZIP ?? '',
                      },
                    })
                  } catch {
                    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
                  }
                }
              }
              // Live pricing remains fail-closed until an admitted tax decision is wired.
              throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
            },
          },
        )
        return json({ data: checkout, requestId: crypto.randomUUID() }, checkout.replayed ? 200 : 201)
      }
      const publishPathMatch = /^\/membership\/plans\/([^/]+)\/publish$/.exec(pathname)
      if (request.method === 'POST' && publishPathMatch) {
        const segments = parseSegments(pathname)
        if (segments.length !== 4 || segments[0] !== 'membership' || segments[1] !== 'plans' || segments[3] !== 'publish') {
          return new Response(null, { status: 404 })
        }
        if (request.body !== null) {
          await request.body.cancel().catch(() => undefined)
          return json({ error: { code: 'VALIDATION_FAILED', message: 'Plan publish does not accept a request body', details: {} }, requestId: crypto.randomUUID() }, 400)
        }
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const membershipWriteStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await publishMembershipPlan(membershipWriteStore, creatorId, segments[2]!, request.headers.get('If-Match'))
        return json({ data: result, requestId: crypto.randomUUID() }, 200, result.etag)
      }
      const planRevisionMatch = /^\/membership\/plans\/([^/]+)$/.exec(pathname)
      if (request.method === 'PUT' && planRevisionMatch) {
        const segments = parseSegments(pathname)
        if (segments.length !== 3 || segments[0] !== 'membership' || segments[1] !== 'plans') {
          return new Response(null, { status: 404 })
        }
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const input = await readJsonBody(request)
        const membershipWriteStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await reviseMembershipPlan(
          membershipWriteStore, creatorId, segments[2]!, request.headers.get('If-Match'), input,
        )
        return json({ data: result, requestId: crypto.randomUUID() }, 200, result.etag)
      }
      const planLifecycleMatch = /^\/membership\/plans\/([^/]+)\/lifecycle$/.exec(pathname)
      if (request.method === 'POST' && planLifecycleMatch) {
        const segments = parseSegments(pathname)
        if (segments.length !== 4 || segments[0] !== 'membership' || segments[1] !== 'plans' || segments[3] !== 'lifecycle') {
          return new Response(null, { status: 404 })
        }
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const value = await readJsonBody(request)
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            Object.keys(value as Record<string, unknown>).length !== 1 ||
            !Object.hasOwn(value, 'action') ||
            !['pause', 'resume', 'retire'].includes(String((value as Record<string, unknown>).action))) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const membershipWriteStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await transitionMembershipPlanLifecycle(
          membershipWriteStore, creatorId, segments[2]!, request.headers.get('If-Match'),
          (value as { action: 'pause' | 'resume' | 'retire' }).action,
        )
        return json({ data: result, requestId: crypto.randomUUID() }, 200, result.etag)
      }
      if (request.method === 'POST' && operation?.operation !== 'createPlan') {
        return json({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Subscription writes are disabled until verified payment-provider synchronization is available.',
            details: {},
          },
          requestId: crypto.randomUUID(),
        }, 503)
      }
      if (!operation) return new Response(null, { status: 404 })
      if (operation.operation === 'createPlan') {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const membershipWriteStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await createMembershipPlanDraft(
          membershipWriteStore,
          principal,
          creatorId,
          await readJsonBody(request),
          request.headers.get('Idempotency-Key'),
        )
        return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201, result.etag)
      }
      if (operation.operation === 'listOwnedPlans') {
        requireCreatorLayer(request)
        const creatorId = requireVerifiedCreatorId(request)
        const url = new URL(request.url)
        const requestedLimit = parseBoundedPositiveInt(url.searchParams.get('limit'), 20, 50)
        const planCatalogStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await listCreatorMembershipPlans(planCatalogStore, creatorId, requestedLimit, url.searchParams.get('cursor'))
        return json({ data: result, requestId: crypto.randomUUID() })
      }
      if (operation.operation === 'listPlans') {
        const url = new URL(request.url)
        const requestedLimit = parseBoundedPositiveInt(url.searchParams.get('limit'), 20, 50)
        const creatorId = url.searchParams.get('creatorId')
        const planCatalogStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await listActiveMembershipPlans(
          planCatalogStore,
          requestedLimit,
          url.searchParams.get('cursor'),
          creatorId,
        )
        return json({ data: result, requestId: crypto.randomUUID() })
      }
      if (operation.operation === 'list') {
        const url = new URL(request.url)
        const requestedLimit = parseBoundedPositiveInt(url.searchParams.get('limit'), 20, 50)
        const requestedPage = parseBoundedPositiveInt(url.searchParams.get('page'), 1, 10000)
        const membershipReadStore = getW07MembershipPostgresPool(runtimeEnv)
        const result = await listSubscriptions(membershipReadStore, principal, requestedLimit, requestedPage)
        return json({ data: result, requestId: crypto.randomUUID() })
      }
      if (typeof operation.subscriptionId !== 'string' || !operation.subscriptionId) {
        throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404)
      }
      const membershipReadStore = getW07MembershipPostgresPool(runtimeEnv)
      const result = await getSubscription(membershipReadStore, principal, operation.subscriptionId)
      return json({ data: result, requestId: crypto.randomUUID() }, 200, result.etag)
    } catch (error) {
      if (error instanceof AdminComplimentaryGrantError) {
        return json({ error: { code: error.code, message: error.code === 'VALIDATION_FAILED' ? 'invalid complimentary grant request' :
          error.code === 'PERMISSION_DENIED' ? 'permission denied' : error.code === 'CONFLICT' ? 'complimentary grant conflicts with an existing entitlement' : 'service unavailable', details: {} }, requestId: crypto.randomUUID() }, error.status)
      }
      if (error instanceof CreatorMarketDeclarationError) {
        const message = error.code === 'VALIDATION_FAILED' ? 'validation failed' :
          error.code === 'RESOURCE_NOT_FOUND' ? 'merchant not found' :
          error.code === 'CONFLICT' ? 'market declaration conflict' : 'service unavailable'
        return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
      }
      if (error instanceof MerchantOnboardingError) {
        return json({ error: { code: error.code, message: error.code === 'VALIDATION_FAILED' ? 'validation failed' : error.code === 'CONFLICT' ? 'merchant onboarding conflict' : 'service unavailable', details: {} }, requestId: crypto.randomUUID() }, error.status)
      }
      if (error instanceof PaymentMethodRuntimeError) {
        return new Response(JSON.stringify({
          error: { code: error.code, message: error.code === 'PRECONDITION_REQUIRED' ? 'precondition required' :
            error.code === 'RESOURCE_NOT_FOUND' ? 'resource not found' :
            error.code === 'CONFLICT' || error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'payment method conflict' :
            error.code === 'VALIDATION_FAILED' ? 'validation failed' :
            error.code === 'SERVICE_UNAVAILABLE' ? 'service unavailable' : error.code, details: {} },
          requestId: crypto.randomUUID(),
        }), { status: error.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
      }
      if (error instanceof JurisdictionPolicyRegistryError) {
        const message = error.code === 'VALIDATION_FAILED' ? 'invalid jurisdiction policy approval request' :
          error.code === 'CONFLICT' ? 'jurisdiction policy approval conflicts with the immutable policy or prior decision' :
          'jurisdiction policy approval service unavailable'
        return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
      }
      if (error instanceof SubscriptionRuntimeError) {
        const message = error.code === 'PERMISSION_DENIED' ? 'permission denied' : error.code === 'PRECONDITION_REQUIRED' ? 'precondition required' : error.code === 'PRECONDITION_FAILED' ? 'precondition failed' : error.code === 'RESOURCE_NOT_FOUND' ? 'resource not found' : error.code === 'INVALID_STATE' ? 'invalid subscription state' : error.code === 'PLAN_NOT_ACTIVE' ? 'membership plan is unavailable' : error.code === 'CONFLICT' ? 'subscription conflict' : error.code === 'VALIDATION_FAILED' ? 'validation failed' : error.code === 'RATE_LIMITED' ? 'too many requests' : error.code === 'SERVICE_UNAVAILABLE' ? 'service unavailable' : error.code
        return new Response(JSON.stringify({ error: { code: error.code, message, details: error.code === 'RATE_LIMITED' ? { retryAfter: 60 } : {} }, requestId: crypto.randomUUID() }), { status: error.status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(error.code === 'RATE_LIMITED' ? { 'retry-after': '60' } : {}) } })
      }
      console.error(error)
      return json({ error: { code: 'INTERNAL_ERROR', message: 'Internal error', details: {} }, requestId: crypto.randomUUID() }, 500)
    }
  },
}
