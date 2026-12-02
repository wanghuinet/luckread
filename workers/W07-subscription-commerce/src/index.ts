/// <reference types="@cloudflare/workers-types" />

import { createMembershipPlanDraft, reviseMembershipPlan, getSubscription, hasActiveCreatorMembership, listActiveMembershipPlans, listCreatorMembershipPlans, listSubscriptions, parseBoundedPositiveInt, publishMembershipPlan, transitionMembershipPlanLifecycle, SubscriptionRuntimeError, validatePrincipal } from './subscription-runtime.js'
import { handleCommerceOrderRequest } from './order-http-runtime.js'
import { resolveCommerceOrderItems } from './order-item-resolution.js'
import { resolveActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js'
import { createMerchantOnboardingPostgres, MerchantOnboardingError } from './merchant-onboarding-postgres.js'
import { declareCreatorMarketsPostgres, listCreatorMarketsPostgres, CreatorMarketDeclarationError } from './creator-market-declaration-postgres.js'
import { submitCreatorMarketQualificationPostgres } from './creator-market-qualification-postgres.js'
import { applyDemoTaxPricing, isDemoPricingEnabled } from './demo-tax-pricing.js'
import { applyTaxJarSandboxPricing } from './taxjar-sandbox-pricing.js'
import { handleCommercePaymentIntentRequest } from './payment-intent-http-runtime.js'
import { handleCommerceRefundRequest } from './refund-http-runtime.js'
import { handleCommerceBillingReadRequest } from './billing-read-http-runtime.js'
import { handleHyperswitchWebhookRequest } from './payment-webhook-http-runtime.js'
import { handleRevenueCatWebhookRequest } from './revenuecat-webhook-http-runtime.js'
import { handleSumsubBuyerJurisdictionWebhookRequest } from './sumsub-webhook-http-runtime.js'
import { handleSumsubBuyerVerificationSessionRequest } from './sumsub-verification-session-http-runtime.js'
import { handleRevenueCatSubscriberReconciliationRequest } from './revenuecat-subscriber-reconciliation-runtime.js'
import { previewSubscriptionPlanChange } from './subscription-plan-change-preview.js'
import { createSubscriptionPlanUpgradeCheckout } from './subscription-plan-change-checkout.js'
import { getScheduledPlanChangeStore, scheduleSubscriptionPlanDowngrade, scheduleSubscriptionBillingIntervalChange } from './subscription-plan-change-schedule.js'
import { startSubscriptionTrialPostgres } from './subscription-trial-postgres.js'
import { listOwnedSavedPaymentMethods, revokeOwnedSavedPaymentMethod, PaymentMethodRuntimeError } from './payment-method-runtime.js'
import { getW07PaymentMethodReadStore, getW07PaymentWebhookPostgresPool } from './neon/payment-method-read-runtime.js'
import {
  getW07MembershipPostgresPool,
} from './neon/membership-database-runtime.js'
import { resolveDemoCommercePricing, resolveDemoRenewalPricing } from './demo-commerce-pricing-resolver.js'
import { runRenewalScheduledBatch } from './renewal-scheduler.js'
import { getW07RenewalCycleStore } from './renewal-cycle-postgres.js'
import { transitionSubscriptionLifecycle } from './subscription-lifecycle-runtime.js'
import { consumeJurisdictionPolicyReviewApprovalPostgres, createJurisdictionPolicyDraftPostgres, JurisdictionPolicyRegistryError, type CreateJurisdictionPolicyDraftInput } from './jurisdiction-policy-registry-postgres.js'

interface RateLimitBinding { limit(input: { key: string }): Promise<{ success: boolean }> }
interface Env {
  W07_DATABASE_DRIVER?: string
  HYPERDRIVE_FINANCE_DB?: { connectionString?: string }
  W07_MEMBERSHIP_DATABASE_DRIVER?: string
  HYPERDRIVE_MEMBERSHIP_DB?: { connectionString?: string }
  W06_GOVERNANCE?: Fetcher
  MEMBERSHIP_RENEWAL_ENABLED?: string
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

      // W03 may ask for a bounded membership decision; this endpoint never
      // returns subscription, plan, payment, order, or financial records.
      if (new URL(request.url).pathname === '/internal/entitlements/check-creator-membership') {
        if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
        await enforceRateLimit(request, runtimeEnv, 'read')
        requireTransport(request, 'W03')
        if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
          throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
        }
        const subscriberId = validatePrincipal(request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? '')
        requireLayer(request)
        const input = await readJsonBody(request)
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input as Record<string, unknown>).length !== 1 ||
            !Object.hasOwn(input, 'creatorId') ||
            typeof (input as { creatorId?: unknown }).creatorId !== 'string') {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const creatorId = validatePrincipal((input as { creatorId: string }).creatorId)
        const membershipStore = getW07MembershipPostgresPool(runtimeEnv)
        const allowed = await hasActiveCreatorMembership(membershipStore, subscriberId, creatorId)
        return json({
          data: { allowed, reason: allowed ? 'ACTIVE_CREATOR_MEMBERSHIP' : 'MEMBERSHIP_REQUIRED' },
          requestId: crypto.randomUUID(),
        })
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
        const correlationId=suppliedCorrelationId.length>0&&suppliedCorrelationId.length<=128&&!/[\\u0000-\\u001f\\u007f]/.test(suppliedCorrelationId)?suppliedCorrelationId:crypto.randomUUID()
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

