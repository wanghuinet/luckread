import { buildAccountStateChangedAuditEvent, type AccountStateChangedAuditInput, type AuditEvent } from './audit-event'
import type { AuditEventStore } from './audit-event-store.js'
import { consumeAccountStateChanged } from './auth-013-queue-consumer'
import { consumeMfaAuditEvent } from './mfa-audit-queue-consumer'
import { consumeSessionRevokedAuditEvent } from './session-revocation-audit-queue-consumer'
import { parseEventEnvelopeMetadata } from '../../W10-async/src/event-envelope.js'
import { processQueueBatch } from '../../W10-async/src/queue-batch.js'
import { QueueTaskFailure } from '../../W10-async/src/retry-policy.js'
import {
  ModerationRuntimeError,
  decideModerationCase,
  deliverModerationOutbox,
  drainModerationOutbox,
  getModerationCase,
  listModerationQueue,
} from './moderation-runtime'
import { createReport, ReportRuntimeError } from './report-runtime'
import { MerchantMarketReviewStoreError, createPostgresMerchantMarketReviewStore } from './merchant-market-review-store-postgres.js'
import { JurisdictionPolicyReviewError, createPostgresJurisdictionPolicyReviewStore, validPolicyEvidenceRefs, type PolicyEvidenceRef, type PolicyReviewTuple } from './jurisdiction-policy-review-store-postgres.js'
import { ProviderCapabilityReviewError, createPostgresProviderCapabilityReviewStore, type ProviderCapabilityTuple, type ProviderCapabilityOutcome } from './provider-capability-review-store-postgres.js'
import { RightsLicenseLifecycleError } from './rights-commercial-license-lifecycle-store-postgres.js'
import { RightsCommercialLicenseStoreError } from './rights-commercial-license-store-postgres.js'
import { D20IpAuthorityStoreError } from './d20-ip-rights-authority-store.js'
import {
  getW06AuditEventStore,
  getW06ModerationQueueReadStore,
  getW06ModerationReportWriteStore,
  getW06ModerationCaseDetailReadStore,
  getW06ModerationDecisionWriteStore,
  getW06ModerationPostgresPool,
  getW06RightsLicenseLifecycleStore,
  getW06D20IpRightsAuthorityStore,
  type W06ModerationDatabaseRuntimeEnv,
} from './neon/moderation-database-runtime.js'

interface RateLimitBinding { limit(input: { key: string }): Promise<{ success: boolean }> }
interface Env extends W06ModerationDatabaseRuntimeEnv {
  W03_CONTENT_MODERATION: Fetcher
  GOVERNANCE_ORIGIN_GLOBAL_LIMITER?: RateLimitBinding
  GOVERNANCE_READ_LIMITER?: RateLimitBinding
  GOVERNANCE_WRITE_LIMITER?: RateLimitBinding
}

const getRateKey = (request: Request): string =>
  request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ||
  request.headers.get('X-LuckRead-Client-IP')?.trim() ||
  'transport:W01'

const enforceRateLimit = async (request: Request, env: Env): Promise<void> => {
  const operation = request.method === 'GET' ? 'read' : 'write'
  if (env.GOVERNANCE_ORIGIN_GLOBAL_LIMITER) {
    const result = await env.GOVERNANCE_ORIGIN_GLOBAL_LIMITER.limit({ key: 'origin:' + operation })
    if (!result.success) throw new ModerationRuntimeError('RATE_LIMITED', 429)
  }
  const actorLimiter = operation === 'read' ? env.GOVERNANCE_READ_LIMITER : env.GOVERNANCE_WRITE_LIMITER
  if (actorLimiter) {
    const result = await actorLimiter.limit({ key: operation + ':' + getRateKey(request) })
    if (!result.success) throw new ModerationRuntimeError('RATE_LIMITED', 429)
  }
}

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/json; charset=utf-8',
    },
  })

const canonicalRequestId = (value?: string): string =>
  value && /^req_[A-Za-z0-9_-]{1,123}$/.test(value)
    ? value
    : 'req_' + crypto.randomUUID().replaceAll('-', '')

const CANONICAL_ERROR_CODES = new Set([
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'INVALID_STATE',
  'PRECONDITION_FAILED',
  'PRECONDITION_REQUIRED',
  'CONFLICT',
  'NOT_FOUND',
  'VALIDATION_FAILED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_IN_PROGRESS',
  'IDEMPOTENCY_KEY_REUSE_CONFLICT',
  'RATE_LIMITED',
  'QUOTA_EXCEEDED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'UPLOAD_REJECTED',
  'RESOURCE_LOCKED',
  'INVALID_CURSOR',
  'CURSOR_EXPIRED',
  'DEPENDENCY_FAILED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
])

export const canonicalErrorCode = (code: string): string => {
  if (CANONICAL_ERROR_CODES.has(code)) return code
  if (code === 'REPORT_WRITE_FAILED' || code.endsWith('_WRITE_FAILED')) return 'INTERNAL_ERROR'
  if (code === 'RELATIONSHIP_BLOCKED' || code === 'SELF_FOLLOW_NOT_ALLOWED') return 'CONFLICT'
  if (code.startsWith('INVALID_')) return 'VALIDATION_FAILED'
  return code
}

const actorTypes = new Set(['user', 'service', 'admin', 'system', 'job'])
const resourceIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const requestIdPattern = /^req_[A-Za-z0-9_-]{1,123}$/
const traceIdPattern = /^[A-Za-z0-9._:-]{1,128}$/

function parseAccountStateChangedInput(value: unknown): AccountStateChangedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_AUDIT_EVENT')

  const input = value as Record<string, unknown>
  const actor = input.actor
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) throw new Error('INVALID_AUDIT_EVENT')

  const actorRecord = actor as Record<string, unknown>
  if (
    typeof actorRecord.actorId !== 'string' ||
    !resourceIdPattern.test(actorRecord.actorId) ||
    typeof actorRecord.actorType !== 'string' ||
    !actorTypes.has(actorRecord.actorType)
  ) throw new Error('INVALID_AUDIT_EVENT')

  if (actorRecord.layer !== undefined && (typeof actorRecord.layer !== 'string' || !/^L[0-8]$/.test(actorRecord.layer))) {
    throw new Error('INVALID_AUDIT_EVENT')
  }
  if (actorRecord.sessionId !== undefined && (typeof actorRecord.sessionId !== 'string' || !resourceIdPattern.test(actorRecord.sessionId))) {
    throw new Error('INVALID_AUDIT_EVENT')
  }
  if (actorRecord.impersonatingActorId !== undefined && (typeof actorRecord.impersonatingActorId !== 'string' || !resourceIdPattern.test(actorRecord.impersonatingActorId))) {
    throw new Error('INVALID_AUDIT_EVENT')
  }

  if (
    typeof input.eventId !== 'string' ||
    !resourceIdPattern.test(input.eventId) ||
    typeof input.userId !== 'string' ||
    !resourceIdPattern.test(input.userId) ||
    typeof input.beforeState !== 'string' ||
    typeof input.afterState !== 'string' ||
    typeof input.occurredAt !== 'string' ||
    !Number.isInteger(input.beforeVersion) ||
    !Number.isInteger(input.afterVersion)
  ) throw new Error('INVALID_AUDIT_EVENT')

  if (
    input.requestId !== undefined &&
    (typeof input.requestId !== 'string' || !requestIdPattern.test(input.requestId)) ||
    input.traceId !== undefined &&
    (typeof input.traceId !== 'string' || !traceIdPattern.test(input.traceId)) ||
    input.reason !== undefined &&
    (typeof input.reason !== 'string' || input.reason.length > 2048) ||
    input.ip !== undefined && typeof input.ip !== 'string' ||
    input.userAgent !== undefined &&
    (typeof input.userAgent !== 'string' || input.userAgent.length > 1024) ||
    Number.isNaN(Date.parse(input.occurredAt as string))
  ) throw new Error('INVALID_AUDIT_EVENT')

  return {
    eventId: input.eventId,
    requestId: input.requestId as string | undefined,
    traceId: input.traceId as string | undefined,
    actor: {
      actorId: actorRecord.actorId,
      actorType: actorRecord.actorType as AccountStateChangedAuditInput['actor']['actorType'],
      ...(actorRecord.layer ? { layer: actorRecord.layer as AccountStateChangedAuditInput['actor']['layer'] } : {}),
      ...(actorRecord.sessionId ? { sessionId: actorRecord.sessionId } : {}),
      ...(actorRecord.impersonatingActorId ? { impersonatingActorId: actorRecord.impersonatingActorId } : {}),
    },
    userId: input.userId,
    beforeState: input.beforeState,
    beforeVersion: input.beforeVersion as number,
    afterState: input.afterState,
    afterVersion: input.afterVersion as number,
    occurredAt: input.occurredAt,
    reason: input.reason as string | undefined,
    ip: input.ip as string | undefined,
    userAgent: input.userAgent as string | undefined,
  }
}

const MODERATION_OPERATION_PERMISSIONS = {
  listModerationQueue: { permission: 'moderation.queue.read', resourceType: 'ModerationQueue' },
  getModerationCase: { permission: 'moderation.case.read', resourceType: 'ModerationCase' },
  decideModerationCase: { permission: 'moderation.decide', resourceType: 'ModerationCase' },
  reviewMerchantMarket: { permission: 'merchant.market.review', resourceType: 'MerchantMarketReview' },
  listMerchantMarketReviews: { permission: 'merchant.market.review', resourceType: 'MerchantMarketReview' },
  reviewJurisdictionPolicy: { permission: 'jurisdiction.policy.review', resourceType: 'JurisdictionPolicyReview' },
  listJurisdictionPolicyReviews: { permission: 'jurisdiction.policy.review', resourceType: 'JurisdictionPolicyReview' },
  reviewProviderCapability: { permission: 'provider.capability.review', resourceType: 'ProviderCapabilityReview' },
  listProviderCapabilityReviews: { permission: 'provider.capability.review', resourceType: 'ProviderCapabilityReview' },
  submitRightsCommercialLicense: { permission: 'rights_commercial_license.submit', resourceType: 'RightsCommercialLicenseRequest' },
  reviewRightsCommercialLicense: { permission: 'rights_commercial_license.review', resourceType: 'RightsCommercialLicenseRequest' },
} as const

type ModerationOperationId = keyof typeof MODERATION_OPERATION_PERMISSIONS
const MODERATION_CASL_POLICY_VERSION = 'casl-l0-l8-v1'

const requireModerationPermission = (
  operationId: ModerationOperationId,
  principal: { userId: string; layer: string },
  request: Request,
): void => {
  const required = MODERATION_OPERATION_PERMISSIONS[operationId]
  if (
    !/^L[0-8]$/.test(principal.layer) ||
    Number(principal.layer.slice(1)) < (operationId === 'submitRightsCommercialLicense' ? 3 : operationId === 'reviewMerchantMarket' || operationId === 'listMerchantMarketReviews' || operationId === 'reviewJurisdictionPolicy' || operationId === 'listJurisdictionPolicyReviews' || operationId === 'reviewProviderCapability' || operationId === 'listProviderCapabilityReviews' || operationId === 'reviewRightsCommercialLicense' ? 7 : 6) ||
    !required ||
    request.headers.get('X-LuckRead-Authz-Decision') !== 'ALLOW' ||
    request.headers.get('X-LuckRead-Authz-Permission') !== required.permission ||
    request.headers.get('X-LuckRead-Authz-Resource-Type') !== required.resourceType ||
    request.headers.get('X-LuckRead-Authz-Policy-Version') !== MODERATION_CASL_POLICY_VERSION ||
    request.headers.get('X-LuckRead-Authz-Subject-Id') !== principal.userId ||
    request.headers.get('X-LuckRead-Authz-Layer') !== principal.layer
  ) {
    throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
  }
}

const requireW01Transport = (request: Request): { userId: string; layer: string; correlationId: string; requestId: string } => {
  if (
    request.headers.get('X-LuckRead-Caller') !== 'W01' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
  ) throw new ModerationRuntimeError('PERMISSION_DENIED', 403)

  const userId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
  const requestId = request.headers.get('X-LuckRead-Request-Id')?.trim() ?? ''
  if (!userId || !layer || !correlationId || !requestId) throw new ModerationRuntimeError('UNAUTHENTICATED', 401)
  return { userId, layer, correlationId, requestId }
}

const requireW07Transport = (request: Request): { userId: string; correlationId: string; requestId: string } => {
  if (
    request.headers.get('X-LuckRead-Caller') !== 'W07' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
  ) throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
  const userId = request.headers.get('X-LuckRead-Principal-User-Id')?.trim() ?? ''
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() ?? ''
  const requestId = request.headers.get('X-LuckRead-Request-Id')?.trim() ?? ''
  if (!userId || userId.length > 256 || /[\u0000-\u001f\u007f]/.test(userId) ||
      !correlationId || correlationId.length > 256 || !requestId || requestId.length > 256) {
    throw new ModerationRuntimeError('UNAUTHENTICATED', 401)
  }
  return { userId, correlationId, requestId }
}

const parseDecision = (value: unknown): {
  decision: 'APPROVED' | 'REJECTED'
  expectedVersion: number
  policyVersion: string
  reasonCode: string
  severity: string
  scope: string
  effectiveAt: string
  expiresAt: string | null
} => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
  const body = value as Record<string, unknown>
  if (
    (body.decision !== 'APPROVED' && body.decision !== 'REJECTED') ||
    !Number.isInteger(body.expectedVersion) ||
    typeof body.policyVersion !== 'string' ||
    typeof body.reasonCode !== 'string' ||
    typeof body.severity !== 'string' ||
    typeof body.scope !== 'string' ||
    typeof body.effectiveAt !== 'string' ||
    (body.expiresAt !== null && body.expiresAt !== undefined && typeof body.expiresAt !== 'string')
  ) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
  const expectedVersion = body.expectedVersion as number
  return {
    decision: body.decision as 'APPROVED' | 'REJECTED',
    expectedVersion,
    policyVersion: body.policyVersion,
    reasonCode: body.reasonCode,
    severity: body.severity,
    scope: body.scope,
    effectiveAt: body.effectiveAt,
    expiresAt: body.expiresAt === undefined ? null : body.expiresAt as string | null,
  }
}

const errorResponse = (error: unknown, requestId?: string): Response => {
  if (error instanceof ReportRuntimeError) {
    const code = canonicalErrorCode(error.code)
    const message =
      error.code === 'UNAUTHENTICATED' ? 'Authentication required' :
      error.code === 'PERMISSION_DENIED' ? 'Permission denied' :
      error.code === 'NOT_FOUND' ? 'Reported resource not found' :
      error.code === 'PRECONDITION_REQUIRED' ? 'Idempotency-Key is required' :
      code === 'CONFLICT' ? 'Conflicting report request' :
      error.code === 'RATE_LIMITED' ? 'Too many reports' :
      error.code === 'REPORT_WRITE_FAILED' ? 'Report could not be created' :
      code === 'INTERNAL_ERROR' ? 'Report could not be created' :
      'Invalid report request'
    const status = code === 'VALIDATION_FAILED' && error.status === 400 ? 422 : code === 'INTERNAL_ERROR' && error.status < 500 ? 500 : error.status
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, status)
  }
  if (error instanceof JurisdictionPolicyReviewError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'NOT_FOUND' ? 'Jurisdiction policy review request not found' : error.code === 'PERMISSION_DENIED' ? 'Reviewer separation or scope requirement failed' : error.code === 'VALIDATION_FAILED' ? 'Invalid jurisdiction policy review request' : error.code === 'CONFLICT' ? 'Jurisdiction policy review conflicts with the current version' : error.code === 'PRECONDITION_FAILED' ? 'Jurisdiction policy review has changed' : error.code === 'INVALID_STATE' ? 'Jurisdiction policy review is not in a reviewable state' : error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key cannot be reused with different input' : 'Jurisdiction policy review service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof ProviderCapabilityReviewError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'NOT_FOUND' ? 'Provider capability review request not found' :
      error.code === 'PERMISSION_DENIED' ? 'Permission denied' :
      error.code === 'VALIDATION_FAILED' ? 'Invalid provider capability review request' :
      error.code === 'CONFLICT' ? 'Provider capability review conflicts with an existing request' :
      error.code === 'PRECONDITION_FAILED' ? 'Provider capability review request has changed' :
      error.code === 'INVALID_STATE' ? 'Provider capability review request is not in a reviewable state' :
      error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key cannot be reused with different input' :
      'Provider capability review service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof MerchantMarketReviewStoreError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'NOT_FOUND' ? 'Market review request not found' : error.code === 'PERMISSION_DENIED' ? 'Permission denied' : error.code === 'VALIDATION_FAILED' ? 'Invalid market qualification request' : error.code === 'CONFLICT' ? 'A different market qualification request already exists' : error.code === 'PRECONDITION_FAILED' ? 'Market review request has changed' : error.code === 'INVALID_STATE' ? 'Market review request is not pending' : error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key cannot be reused with different input' : 'Market review service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof D20IpAuthorityStoreError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'NOT_FOUND' ? 'IP rights resource not found' :
      error.code === 'CONFLICT' ? 'IP rights state or version conflict' :
      error.code === 'VALIDATION_FAILED' ? 'Invalid IP rights request' : 'IP rights service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof RightsLicenseLifecycleError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'NOT_FOUND' ? 'Rights application not found' :
      error.code === 'PERMISSION_DENIED' ? 'Independent reviewer separation required' :
      error.code === 'PRECONDITION_FAILED' ? 'Rights application has changed' :
      error.code === 'INVALID_STATE' ? 'Rights application is not in a reviewable state' :
      error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key cannot be reused with different input' :
      error.code === 'VALIDATION_FAILED' ? 'Invalid rights application or review decision' :
      'Rights review service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof RightsCommercialLicenseStoreError) {
    const code = canonicalErrorCode(error.code)
    const message = error.code === 'VALIDATION_FAILED' ? 'Invalid rights verification request' : 'Rights verification service unavailable'
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, error.status)
  }
  if (error instanceof ModerationRuntimeError) {
    const code = canonicalErrorCode(error.code)
    const message =
      error.code === 'UNAUTHENTICATED' ? 'Authentication required' :
      error.code === 'PERMISSION_DENIED' ? 'Permission denied' :
      error.code === 'NOT_FOUND' ? 'Moderation case not found' :
      error.code === 'PRECONDITION_REQUIRED' ? 'If-Match and Idempotency-Key are required' :
      error.code === 'PRECONDITION_FAILED' ? 'Moderation case has changed' :
      error.code === 'INVALID_STATE' ? 'Invalid moderation case state' :
      error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key cannot be reused with different input' :
      error.code === 'REPORT_WRITE_FAILED' ? 'Report could not be created' :
      code === 'CONFLICT' ? 'Conflicting moderation request' :
      code === 'INTERNAL_ERROR' ? 'Moderation service unavailable' :
      error.code === 'SERVICE_UNAVAILABLE' ? 'Moderation service unavailable' :
      'Invalid moderation request'
    const status = code === 'VALIDATION_FAILED' && error.status === 400 ? 422 : code === 'INTERNAL_ERROR' && error.status < 500 ? 500 : error.status
    return json({ error: { code, message, details: {} }, requestId: canonicalRequestId(requestId) }, status)
  }
  return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Moderation service unavailable', details: {} }, requestId: canonicalRequestId(requestId) }, 503)
}

type MembershipPlanAuditInput = {
  eventId: string
  planId: string
  creatorId: string
  planVersion: 1
  status: 'DRAFT'
  visibility: 'PRIVATE'
  occurredAt: string
  name: string
  tier: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  minimumPriceMinor: number | null
  suggestedPriceMinor: number | null
  maximumPriceMinor: number | null
  offerKind: 'STANDARD' | 'FOUNDING'
  foundingCapacity: number | null
  currency: string
}




type CouponOperationAuditInput = {
  eventId: string
  targetType: 'Coupon' | 'CouponReservation'
  targetId: string
  couponId: string
  couponVersion: number
  operation: 'CREATED' | 'REVISED' | 'PUBLISHED' | 'SUSPENDED' | 'REVOKED' | 'RESERVED' | 'ORDER_ATTACHED' | 'REDEEMED' | 'RELEASED' | 'EXPIRED' | 'REFUND_NO_RESTORE' | 'DISPUTE_NO_RESTORE'
  issuerType: 'CREATOR' | 'PLATFORM' | null
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
  scopeRef: string
  currency: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
  subtotalMinor: number | null
  discountMinor: number | null
  marketCode: string | null
  orderId: string | null
  occurredAt: string
}

type MembershipPlanPublishRequestAuditInput = {
  eventId: string
  planId: string
  creatorId: string
  expectedVersion: number
  requestedStatus: 'ACTIVE'
  requestedVisibility: 'PUBLIC'
}

type MembershipPlanPublishAuditInput = {
  eventId: string
  planId: string
  creatorId: string
  planVersion: number
  status: 'ACTIVE'
  visibility: 'PUBLIC'
  version: number
  occurredAt: string
  name: string
  tier: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  minimumPriceMinor: number | null
  suggestedPriceMinor: number | null
  maximumPriceMinor: number | null
  offerKind: 'STANDARD' | 'FOUNDING'
  foundingCapacity: number | null
  currency: string
}


type MembershipPlanUpdateRequestAuditInput = {
  eventId: string
  planId: string
  creatorId: string
  expectedVersion: number
  idempotencyKey: string
  name: string
  tier: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  minimumPriceMinor: number | null
  suggestedPriceMinor: number | null
  maximumPriceMinor: number | null
  offerKind: 'STANDARD' | 'FOUNDING'
  foundingCapacity: number | null
  currency: string
  benefits: string[]
}

type MembershipPlanUpdateAuditInput = {
  eventId: string
  planId: string
  creatorId: string
  expectedVersion: number
  planVersion: number
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED'
  visibility: 'PRIVATE' | 'PUBLIC'
  version: number
  occurredAt: string
  name: string
  tier: string
  billingInterval: 'MONTHLY' | 'YEARLY'
  priceMode: 'FIXED' | 'FLEXIBLE'
  priceMinor: number | null
  minimumPriceMinor: number | null
  suggestedPriceMinor: number | null
  maximumPriceMinor: number | null
  offerKind: 'STANDARD' | 'FOUNDING'
  foundingCapacity: number | null
  currency: string
  benefits: string[]
}

type MembershipPlanLifecycleRequestAuditInput = {
  eventId: string; planId: string; creatorId: string; expectedVersion: number
  action: 'pause' | 'resume' | 'retire'; requestedStatus: 'PAUSED' | 'ACTIVE' | 'RETIRED'; requestedVisibility: 'PRIVATE' | 'PUBLIC'
}
type MembershipPlanLifecycleAuditInput = {
  eventId: string; planId: string; creatorId: string; expectedVersion: number
  planVersion: number; action: 'pause' | 'resume' | 'retire'; status: 'PAUSED' | 'ACTIVE' | 'RETIRED'
  visibility: 'PRIVATE' | 'PUBLIC'; version: number; occurredAt: string
}

type CommerceOrderAuditInput = {
  eventId: string
  orderId: string
  occurredAt: string
  status: 'CREATED'
  version: number
  currency: string
  subtotalMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
}

type GroupWorkspaceOperationRequestAuditInput = {
  eventId: string
  operation: 'WORKSPACE_CREATE' | 'INVITATION_CREATE' | 'INVITATION_ACCEPT' | 'INVITATION_REVOKE' | 'MEMBER_ROLE_CHANGE' | 'MEMBER_REMOVE' | 'MEMBER_SEAT_ASSIGN' | 'MEMBER_SEAT_TRANSFER'
  organizationId: string | null
  invitationId: string | null
  membershipId: string | null
  targetMembershipId: string | null
  inviteeSubjectId: string | null
  invitationTokenDigest: string | null
  expectedVersion: number | null
  role: 'owner' | 'admin' | 'member' | null
  idempotencyKey: string
}

type PaymentMethodRevocationRequestAuditInput = {
  eventId: string
  savedPaymentMethodId: string
  idempotencyKey: string
}

type PushEndpointMutationAuditInput = {
  eventId: string
  installationId: string
  operation: 'REGISTER' | 'REMOVE'
  idempotencyKey: string
  platform: 'ios' | 'android' | null
  permissionStatus: 'granted' | 'denied' | 'undetermined' | null
}

type NotificationPreferencesMutationAuditInput = {
  eventId: string
  preferences: Partial<{ follow: boolean; like: boolean; comment: boolean; mention: boolean }>
}

type SubscriptionPlanChangeRequestAuditInput = {
  eventId: string
  attemptId: string
  subscriberId: string
  subscriptionId: string
  targetPlanId: string
  changeType: 'UPGRADE' | 'DOWNGRADE_SCHEDULE' | 'BILLING_INTERVAL_CHANGE_SCHEDULE'
  expectedEtag: string
  requestedAt: string
}

type SubscriptionPlanUpgradeAppliedAuditInput = {
  eventId: string
  attemptId: string
  subscriberId: string
  subscriptionId: string
  orderId: string
  fromPlanId: string
  fromPlanVersion: number
  toPlanId: string
  toPlanVersion: number
  expectedSubscriptionVersion: number
  appliedSubscriptionVersion: number
  occurredAt: string
}

type SubscriptionPlanChangeAppliedAuditInput = {
  eventId: string
  changeId: string
  changeType: 'DOWNGRADE' | 'BILLING_INTERVAL_CHANGE'
  subscriberId: string
  subscriptionId: string
  fromPlanId: string
  fromPlanVersion: number
  toPlanId: string
  toPlanVersion: number
  expectedSubscriptionVersion: number
  appliedSubscriptionVersion: number
  effectiveAt: string
  occurredAt: string
}


type SubscriptionTrialStartedAuditInput = {
  eventId: string
  subscriptionId: string
  subscriberId: string
  creatorId: string
  planId: string
  planVersion: number
  trialStartedAt: string
  trialEndsAt: string
  trialPeriodDays: number
  occurredAt: string
  consentId?: string
  termsHash?: string
  buyerMarketCode?: string
  acceptanceId?: string
  consentAcceptedAt?: string
}

type SubscriptionTrialTermsIssuedAuditInput = {
  eventId: string
  consentId: string
  subscriberId: string
  creatorId: string
  planId: string
  planVersion: number
  trialPeriodDays: number
  buyerMarketCode: string
  termsHash: string
  presentedAt: string
  expiresAt: string
}

type SubscriptionTrialConvertedAuditInput = {
  eventId: string
  subscriptionId: string
  subscriberId: string
  creatorId: string
  planId: string
  planVersion: number
  trialStartedAt: string
  trialEndsAt: string
  convertedAt: string
  paidPeriodStartedAt: string
  paidPeriodEndsAt: string
  orderId: string
  paymentId: string
  cycleId: string
}

async function readBoundedAuditJson(request: Request, maxBytes: number): Promise<unknown> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes)) {
    throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
  }
  if (!request.body) throw new Error('INVALID_COMMERCE_ORDER_AUDIT')

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
      }
      chunks.push(part.value)
    }
  } catch {
    throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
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
    throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
  }
}


function parseSubscriptionTrialStartedAuditInput(value: unknown): SubscriptionTrialStartedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_STARTED_AUDIT')
  }
  const body = value as Record<string, unknown>
  const required = new Set(['eventId', 'subscriptionId', 'subscriberId', 'creatorId', 'planId', 'planVersion', 'trialStartedAt', 'trialEndsAt', 'trialPeriodDays', 'occurredAt'])
  const optionalConsent = ['consentId', 'termsHash', 'buyerMarketCode', 'acceptanceId', 'consentAcceptedAt']
  const keys = Object.keys(body)
  const consentFieldCount = optionalConsent.filter((key) => Object.hasOwn(body, key)).length
  if (keys.some((key) => !required.has(key) && !optionalConsent.includes(key)) ||
      [...required].some((key) => !Object.hasOwn(body, key)) ||
      (consentFieldCount !== 0 && consentFieldCount !== optionalConsent.length)) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_STARTED_AUDIT')
  }
  const validId = (input: unknown): input is string =>
    typeof input === 'string' && input.length >= 1 && input.length <= 256 &&
    input.trim() === input && !(/[\u0000-\u001f\u007f]/.test(input))
  const canonicalIso = (input: unknown): input is string =>
    typeof input === 'string' && !Number.isNaN(Date.parse(input)) && new Date(input).toISOString() === input
  if (
    typeof body.subscriptionId !== 'string' || !/^sub_[a-f0-9]{64}$/.test(body.subscriptionId) ||
    body.eventId !== 'evt_subscription_trial_started_' + body.subscriptionId ||
    !validId(body.subscriberId) || !validId(body.creatorId) ||
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    !Number.isSafeInteger(body.planVersion) || (body.planVersion as number) < 1 ||
    !Number.isSafeInteger(body.trialPeriodDays) || (body.trialPeriodDays as number) < 1 || (body.trialPeriodDays as number) > 30 ||
    !canonicalIso(body.trialStartedAt) || !canonicalIso(body.trialEndsAt) ||
    Date.parse(body.trialEndsAt) - Date.parse(body.trialStartedAt) !== (body.trialPeriodDays as number) * 86_400_000 ||
    body.occurredAt !== body.trialStartedAt ||
    (consentFieldCount === optionalConsent.length && (
      typeof body.consentId !== 'string' || !/^trc_[a-f0-9]{32}$/.test(body.consentId) ||
      typeof body.termsHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.termsHash) ||
      typeof body.buyerMarketCode !== 'string' || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(body.buyerMarketCode) ||
      typeof body.acceptanceId !== 'string' || !/^tca_[a-f0-9]{32}$/.test(body.acceptanceId) ||
      !canonicalIso(body.consentAcceptedAt) ||
      Date.parse(body.consentAcceptedAt) < Date.parse(body.trialStartedAt) ||
      Date.parse(body.consentAcceptedAt) > Date.parse(body.trialStartedAt) + 5 * 60_000
    ))
  ) throw new Error('INVALID_SUBSCRIPTION_TRIAL_STARTED_AUDIT')
  return body as SubscriptionTrialStartedAuditInput
}

function parseSubscriptionTrialTermsIssuedAuditInput(value: unknown): SubscriptionTrialTermsIssuedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_TERMS_ISSUED_AUDIT')
  }
  const body = value as Record<string, unknown>
  const allowed = new Set([
    'eventId', 'consentId', 'subscriberId', 'creatorId', 'planId', 'planVersion',
    'trialPeriodDays', 'buyerMarketCode', 'termsHash', 'presentedAt', 'expiresAt',
  ])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key))) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_TERMS_ISSUED_AUDIT')
  }
  const validId = (input: unknown): input is string =>
    typeof input === 'string' && input.length >= 1 && input.length <= 256 &&
    input.trim() === input && !(/[\u0000-\u001f\u007f]/.test(input))
  const canonicalIso = (input: unknown): input is string =>
    typeof input === 'string' && !Number.isNaN(Date.parse(input)) && new Date(input).toISOString() === input
  if (
    typeof body.consentId !== 'string' || !/^trc_(?:[a-f0-9]{32}|[a-f0-9-]{36})$/.test(body.consentId) ||
    body.eventId !== 'evt_subscription_trial_terms_issued_' + body.consentId ||
    !validId(body.subscriberId) || !validId(body.creatorId) ||
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    !Number.isSafeInteger(body.planVersion) || (body.planVersion as number) < 1 ||
    !Number.isSafeInteger(body.trialPeriodDays) || (body.trialPeriodDays as number) < 1 || (body.trialPeriodDays as number) > 30 ||
    typeof body.buyerMarketCode !== 'string' || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(body.buyerMarketCode) ||
    typeof body.termsHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.termsHash) ||
    !canonicalIso(body.presentedAt) || !canonicalIso(body.expiresAt) ||
    Date.parse(body.expiresAt) - Date.parse(body.presentedAt) !== 5 * 60_000
  ) throw new Error('INVALID_SUBSCRIPTION_TRIAL_TERMS_ISSUED_AUDIT')
  return body as SubscriptionTrialTermsIssuedAuditInput
}

function parseSubscriptionTrialConvertedAuditInput(value: unknown): SubscriptionTrialConvertedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_CONVERTED_AUDIT')
  }
  const body = value as Record<string, unknown>
  const allowed = new Set([
    'eventId', 'subscriptionId', 'subscriberId', 'creatorId', 'planId', 'planVersion',
    'trialStartedAt', 'trialEndsAt', 'convertedAt', 'paidPeriodStartedAt', 'paidPeriodEndsAt',
    'orderId', 'paymentId', 'cycleId',
  ])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key))) {
    throw new Error('INVALID_SUBSCRIPTION_TRIAL_CONVERTED_AUDIT')
  }
  const validId = (input: unknown): input is string =>
    typeof input === 'string' && input.length >= 1 && input.length <= 256 &&
    input.trim() === input && !(/[\u0000-\u001f\u007f]/.test(input))
  const canonicalIso = (input: unknown): input is string =>
    typeof input === 'string' && !Number.isNaN(Date.parse(input)) && new Date(input).toISOString() === input
  if (
    typeof body.subscriptionId !== 'string' || !/^sub_[a-f0-9]{64}$/.test(body.subscriptionId) ||
    body.eventId !== 'evt_subscription_trial_converted_' + body.subscriptionId ||
    !validId(body.subscriberId) || !validId(body.creatorId) ||
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    !Number.isSafeInteger(body.planVersion) || (body.planVersion as number) < 1 ||
    !canonicalIso(body.trialStartedAt) || !canonicalIso(body.trialEndsAt) ||
    !canonicalIso(body.convertedAt) || !canonicalIso(body.paidPeriodStartedAt) ||
    !canonicalIso(body.paidPeriodEndsAt) ||
    body.trialStartedAt >= body.trialEndsAt ||
    body.trialEndsAt !== body.convertedAt || body.convertedAt !== body.paidPeriodStartedAt ||
    body.paidPeriodEndsAt <= body.paidPeriodStartedAt ||
    typeof body.orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(body.orderId) ||
    typeof body.paymentId !== 'string' || !/^pay_[A-Za-z0-9]{26}$/.test(body.paymentId) ||
    typeof body.cycleId !== 'string' || !/^rcy_[A-Za-z0-9]{26}$/.test(body.cycleId)
  ) throw new Error('INVALID_SUBSCRIPTION_TRIAL_CONVERTED_AUDIT')
  return body as SubscriptionTrialConvertedAuditInput
}

function parseSubscriptionPlanChangeRequestAuditInput(value: unknown): SubscriptionPlanChangeRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_SUBSCRIPTION_PLAN_CHANGE_REQUEST_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'attemptId', 'subscriberId', 'subscriptionId', 'targetPlanId', 'changeType', 'expectedEtag', 'requestedAt'])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key))) {
    throw new Error('INVALID_SUBSCRIPTION_PLAN_CHANGE_REQUEST_AUDIT')
  }
  if (
    typeof body.attemptId !== 'string' ||
    (body.changeType === 'UPGRADE' && !/^suca_[a-f0-9]{64}$/.test(body.attemptId)) ||
    ((body.changeType === 'DOWNGRADE_SCHEDULE' || body.changeType === 'BILLING_INTERVAL_CHANGE_SCHEDULE') &&
      !/^sudc_[a-f0-9]{64}$/.test(body.attemptId)) ||
    (body.changeType !== 'UPGRADE' && body.changeType !== 'DOWNGRADE_SCHEDULE' &&
      body.changeType !== 'BILLING_INTERVAL_CHANGE_SCHEDULE') ||
    body.eventId !== (body.changeType === 'UPGRADE'
      ? 'evt_subscription_plan_upgrade_requested_' + body.attemptId
      : body.changeType === 'DOWNGRADE_SCHEDULE'
        ? 'evt_subscription_plan_downgrade_scheduled_' + body.attemptId
        : 'evt_subscription_billing_interval_change_requested_' + body.attemptId) ||
    typeof body.subscriberId !== 'string' || body.subscriberId.length < 1 || body.subscriberId.length > 256 ||
    body.subscriberId.trim() !== body.subscriberId || /[\u0000-\u001f\u007f]/.test(body.subscriberId) ||
    typeof body.subscriptionId !== 'string' || body.subscriptionId.length < 1 || body.subscriptionId.length > 256 ||
    body.subscriptionId.trim() !== body.subscriptionId || /[\u0000-\u001f\u007f]/.test(body.subscriptionId) ||
    typeof body.targetPlanId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.targetPlanId) ||
    typeof body.expectedEtag !== 'string' || !/^"lr-v([1-9]\d*)"$/.test(body.expectedEtag) ||
    typeof body.requestedAt !== 'string' || Number.isNaN(Date.parse(body.requestedAt)) ||
    new Date(body.requestedAt).toISOString() !== body.requestedAt
  ) throw new Error('INVALID_SUBSCRIPTION_PLAN_CHANGE_REQUEST_AUDIT')
  return body as SubscriptionPlanChangeRequestAuditInput
}

function parseSubscriptionPlanUpgradeAppliedAuditInput(value: unknown): SubscriptionPlanUpgradeAppliedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_SUBSCRIPTION_PLAN_UPGRADE_APPLIED_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'attemptId', 'subscriberId', 'subscriptionId', 'orderId', 'fromPlanId', 'fromPlanVersion', 'toPlanId', 'toPlanVersion', 'expectedSubscriptionVersion', 'appliedSubscriptionVersion', 'occurredAt'])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key))) {
    throw new Error('INVALID_SUBSCRIPTION_PLAN_UPGRADE_APPLIED_AUDIT')
  }
  if (
    typeof body.attemptId !== 'string' || !/^suca_[a-f0-9]{64}$/.test(body.attemptId) ||
    body.eventId !== 'evt_subscription_plan_upgraded_' + body.attemptId ||
    typeof body.subscriberId !== 'string' || body.subscriberId.length < 1 || body.subscriberId.length > 256 ||
    body.subscriberId.trim() !== body.subscriberId || /[\u0000-\u001f\u007f]/.test(body.subscriberId) ||
    typeof body.subscriptionId !== 'string' || body.subscriptionId.length < 1 || body.subscriptionId.length > 256 ||
    body.subscriptionId.trim() !== body.subscriptionId || /[\u0000-\u001f\u007f]/.test(body.subscriptionId) ||
    typeof body.orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(body.orderId) ||
    typeof body.fromPlanId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.fromPlanId) ||
    !Number.isSafeInteger(body.fromPlanVersion) || (body.fromPlanVersion as number) < 1 ||
    typeof body.toPlanId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.toPlanId) ||
    !Number.isSafeInteger(body.toPlanVersion) || (body.toPlanVersion as number) < 1 ||
    !Number.isSafeInteger(body.expectedSubscriptionVersion) || (body.expectedSubscriptionVersion as number) < 1 ||
    !Number.isSafeInteger(body.appliedSubscriptionVersion) ||
    body.appliedSubscriptionVersion !== (body.expectedSubscriptionVersion as number) + 1 ||
    typeof body.occurredAt !== 'string' || Number.isNaN(Date.parse(body.occurredAt)) ||
    new Date(body.occurredAt).toISOString() !== body.occurredAt
  ) throw new Error('INVALID_SUBSCRIPTION_PLAN_UPGRADE_APPLIED_AUDIT')
  return body as SubscriptionPlanUpgradeAppliedAuditInput
}
function parseSubscriptionPlanChangeAppliedAuditInput(value: unknown): SubscriptionPlanChangeAppliedAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_SUBSCRIPTION_PLAN_DOWNGRADE_APPLIED_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'changeId', 'changeType', 'subscriberId', 'subscriptionId', 'fromPlanId', 'fromPlanVersion', 'toPlanId', 'toPlanVersion', 'expectedSubscriptionVersion', 'appliedSubscriptionVersion', 'effectiveAt', 'occurredAt'])
  const legacyAllowed = new Set(['eventId', 'changeId', 'subscriberId', 'subscriptionId', 'fromPlanId', 'fromPlanVersion', 'toPlanId', 'toPlanVersion', 'expectedSubscriptionVersion', 'appliedSubscriptionVersion', 'effectiveAt', 'occurredAt'])
  const keys = Object.keys(body)
  if (!((keys.length === allowed.size && keys.every((key) => allowed.has(key))) ||
        (keys.length === legacyAllowed.size && keys.every((key) => legacyAllowed.has(key))))) {
    throw new Error('INVALID_SUBSCRIPTION_PLAN_DOWNGRADE_APPLIED_AUDIT')
  }
  const changeType = body.changeType ?? 'DOWNGRADE'
  if (
    typeof body.changeId !== 'string' || !/^sudc_[a-f0-9]{64}$/.test(body.changeId) ||
    (changeType !== 'DOWNGRADE' && changeType !== 'BILLING_INTERVAL_CHANGE') ||
    body.eventId !== (changeType === 'DOWNGRADE'
      ? 'evt_subscription_plan_downgrade_applied_' + body.changeId
      : 'evt_subscription_billing_interval_changed_' + body.changeId) ||
    typeof body.subscriberId !== 'string' || body.subscriberId.length < 1 || body.subscriberId.length > 256 ||
    body.subscriberId.trim() !== body.subscriberId || /[\u0000-\u001f\u007f]/.test(body.subscriberId) ||
    typeof body.subscriptionId !== 'string' || body.subscriptionId.length < 1 || body.subscriptionId.length > 256 ||
    body.subscriptionId.trim() !== body.subscriptionId || /[\u0000-\u001f\u007f]/.test(body.subscriptionId) ||
    typeof body.fromPlanId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.fromPlanId) ||
    !Number.isSafeInteger(body.fromPlanVersion) || (body.fromPlanVersion as number) < 1 ||
    typeof body.toPlanId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.toPlanId) ||
    !Number.isSafeInteger(body.toPlanVersion) || (body.toPlanVersion as number) < 1 ||
    !Number.isSafeInteger(body.expectedSubscriptionVersion) || (body.expectedSubscriptionVersion as number) < 1 ||
    !Number.isSafeInteger(body.appliedSubscriptionVersion) ||
    body.appliedSubscriptionVersion !== (body.expectedSubscriptionVersion as number) + 1 ||
    typeof body.effectiveAt !== 'string' || Number.isNaN(Date.parse(body.effectiveAt)) ||
    new Date(body.effectiveAt).toISOString() !== body.effectiveAt ||
    typeof body.occurredAt !== 'string' || Number.isNaN(Date.parse(body.occurredAt)) ||
    new Date(body.occurredAt).toISOString() !== body.occurredAt
  ) throw new Error('INVALID_SUBSCRIPTION_PLAN_DOWNGRADE_APPLIED_AUDIT')
  return { ...body, changeType } as SubscriptionPlanChangeAppliedAuditInput
}


function parsePaymentMethodRevocationRequestAuditInput(value: unknown): PaymentMethodRevocationRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_PAYMENT_METHOD_REVOCATION_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'savedPaymentMethodId', 'idempotencyKey'])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key)) ||
      typeof body.eventId !== 'string' || !/^evt_pm_revoke_requested_[a-f0-9]{64}$/.test(body.eventId) ||
      typeof body.savedPaymentMethodId !== 'string' || !/^spm_[A-Za-z0-9]{26}$/.test(body.savedPaymentMethodId) ||
      typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.idempotencyKey)) {
    throw new Error('INVALID_PAYMENT_METHOD_REVOCATION_AUDIT')
  }
  return body as PaymentMethodRevocationRequestAuditInput
}

function parsePushEndpointMutationAuditInput(value: unknown): PushEndpointMutationAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_PUSH_ENDPOINT_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'installationId', 'operation', 'idempotencyKey', 'platform', 'permissionStatus'])
  if (
    Object.keys(body).length !== allowed.size ||
    Object.keys(body).some((key) => !allowed.has(key)) ||
    typeof body.eventId !== 'string' || !/^evt_push_endpoint_[a-f0-9]{64}$/.test(body.eventId) ||
    typeof body.installationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.installationId) ||
    (body.operation !== 'REGISTER' && body.operation !== 'REMOVE') ||
    typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.idempotencyKey)
  ) throw new Error('INVALID_PUSH_ENDPOINT_AUDIT')

  if (body.operation === 'REGISTER') {
    if (
      (body.platform !== 'ios' && body.platform !== 'android') ||
      !['granted', 'denied', 'undetermined'].includes(String(body.permissionStatus))
    ) throw new Error('INVALID_PUSH_ENDPOINT_AUDIT')
  } else if (body.platform !== null || body.permissionStatus !== null) {
    throw new Error('INVALID_PUSH_ENDPOINT_AUDIT')
  }
  return body as PushEndpointMutationAuditInput
}

function parseNotificationPreferencesMutationAuditInput(value: unknown): NotificationPreferencesMutationAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_NOTIFICATION_PREFERENCES_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'preferences'])
  if (
    Object.keys(body).length !== allowed.size ||
    Object.keys(body).some(key => !allowed.has(key)) ||
    typeof body.eventId !== 'string' ||
    !/^evt_notification_preferences_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.eventId) ||
    !body.preferences || typeof body.preferences !== 'object' || Array.isArray(body.preferences)
  ) throw new Error('INVALID_NOTIFICATION_PREFERENCES_AUDIT')
  const preferences = body.preferences as Record<string, unknown>
  const keys = Object.keys(preferences)
  const allowedPreferences = new Set(['follow', 'like', 'comment', 'mention'])
  if (keys.length === 0 || keys.some(key => !allowedPreferences.has(key)) || keys.some(key => typeof preferences[key] !== 'boolean')) {
    throw new Error('INVALID_NOTIFICATION_PREFERENCES_AUDIT')
  }
  return body as NotificationPreferencesMutationAuditInput
}

function parseGroupWorkspaceOperationRequestAuditInput(value: unknown): GroupWorkspaceOperationRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_GROUP_WORKSPACE_OPERATION_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'operation', 'organizationId', 'invitationId', 'membershipId', 'targetMembershipId', 'inviteeSubjectId', 'invitationTokenDigest', 'expectedVersion', 'role', 'idempotencyKey'])
  if (Object.keys(body).some(key => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_GROUP_WORKSPACE_OPERATION_AUDIT')
  }
  const validId = (item: unknown): item is string =>
    typeof item === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(item)
  if (
    typeof body.eventId !== 'string' || !/^evt_group_workspace_operation_requested_[a-f0-9]{64}$/.test(body.eventId) ||
    !['WORKSPACE_CREATE', 'INVITATION_CREATE', 'INVITATION_ACCEPT', 'INVITATION_REVOKE', 'MEMBER_ROLE_CHANGE', 'MEMBER_REMOVE', 'MEMBER_SEAT_ASSIGN', 'MEMBER_SEAT_TRANSFER'].includes(String(body.operation)) ||
    !(body.organizationId === null || validId(body.organizationId)) ||
    !(body.invitationId === null || validId(body.invitationId)) ||
    !(body.membershipId === null || validId(body.membershipId)) ||
    !(body.targetMembershipId === null || validId(body.targetMembershipId)) ||
    !(body.inviteeSubjectId === null || validId(body.inviteeSubjectId)) ||
    !(body.invitationTokenDigest === null || (typeof body.invitationTokenDigest === 'string' && /^[a-f0-9]{64}$/.test(body.invitationTokenDigest))) ||
    !(body.expectedVersion === null || (typeof body.expectedVersion === 'number' && Number.isSafeInteger(body.expectedVersion) && body.expectedVersion >= 1)) ||
    !(body.role === null || body.role === 'owner' || body.role === 'admin' || body.role === 'member') ||
    typeof body.idempotencyKey !== 'string' || !/^[a-f0-9]{64}$/.test(body.idempotencyKey)
  ) throw new Error('INVALID_GROUP_WORKSPACE_OPERATION_AUDIT')
  const operation = body.operation
  const noMemberFields = body.membershipId === null && body.targetMembershipId === null && body.expectedVersion === null
  const shapeValid =
    (operation === 'WORKSPACE_CREATE' && body.organizationId === null && body.invitationId === null && body.membershipId === null && body.inviteeSubjectId === null && body.expectedVersion === null && body.invitationTokenDigest === null && body.role === null) ||
    (operation === 'INVITATION_CREATE' && body.organizationId !== null && body.invitationId === null && body.membershipId === null && body.inviteeSubjectId !== null && body.invitationTokenDigest === null && body.expectedVersion === null && (body.role === 'admin' || body.role === 'member')) ||
    (operation === 'INVITATION_ACCEPT' && body.organizationId === null && body.invitationId === null && body.membershipId === null && body.inviteeSubjectId !== null && body.invitationTokenDigest !== null && body.expectedVersion === null && body.role === null) ||
    (operation === 'INVITATION_REVOKE' && body.organizationId !== null && body.invitationId !== null && body.membershipId === null && body.inviteeSubjectId === null && body.invitationTokenDigest === null && body.expectedVersion === null && body.role === null) ||
    (operation === 'MEMBER_ROLE_CHANGE' && body.organizationId !== null && body.invitationId === null && body.membershipId !== null && body.targetMembershipId === null && body.inviteeSubjectId === null && body.invitationTokenDigest === null && body.expectedVersion !== null && body.role !== null) ||
    (operation === 'MEMBER_REMOVE' && body.organizationId !== null && body.invitationId === null && body.membershipId !== null && body.targetMembershipId === null && body.inviteeSubjectId === null && body.invitationTokenDigest === null && body.expectedVersion !== null && body.role === null) ||
    (operation === 'MEMBER_SEAT_ASSIGN' && body.organizationId !== null && body.invitationId === null && body.membershipId !== null && body.targetMembershipId === null && body.inviteeSubjectId === null && body.invitationTokenDigest === null && body.expectedVersion !== null && body.role === null) ||
    (operation === 'MEMBER_SEAT_TRANSFER' && body.organizationId !== null && body.invitationId === null && body.membershipId !== null && body.targetMembershipId !== null && body.targetMembershipId !== body.membershipId && body.inviteeSubjectId === null && body.invitationTokenDigest === null && body.expectedVersion !== null && body.role === null)
  if (!shapeValid || (operation !== 'INVITATION_ACCEPT' && body.invitationTokenDigest !== null) || ((operation !== 'MEMBER_ROLE_CHANGE' && operation !== 'MEMBER_REMOVE' && operation !== 'MEMBER_SEAT_ASSIGN' && operation !== 'MEMBER_SEAT_TRANSFER') && !noMemberFields)) throw new Error('INVALID_GROUP_WORKSPACE_OPERATION_AUDIT')
  return body as GroupWorkspaceOperationRequestAuditInput
}

function parseCommerceOrderAuditInput(value: unknown): CommerceOrderAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'orderId', 'occurredAt', 'status', 'version', 'currency', 'subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
  }
  const safeMinor = (input: unknown): input is number =>
    typeof input === 'number' && Number.isSafeInteger(input) && input >= 0
  if (
    typeof body.orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(body.orderId) ||
    body.eventId !== 'evt_order_created_' + body.orderId ||
    typeof body.occurredAt !== 'string' || Number.isNaN(Date.parse(body.occurredAt)) ||
    body.status !== 'CREATED' ||
    typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version < 1 ||
    typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
    !safeMinor(body.subtotalMinor) || !safeMinor(body.discountMinor) ||
    !safeMinor(body.taxMinor) || !safeMinor(body.totalMinor) ||
    body.discountMinor > body.subtotalMinor ||
    !Number.isSafeInteger(body.subtotalMinor - body.discountMinor + body.taxMinor) ||
    body.totalMinor !== body.subtotalMinor - body.discountMinor + body.taxMinor
  ) throw new Error('INVALID_COMMERCE_ORDER_AUDIT')
  return body as CommerceOrderAuditInput
}

function validMembershipPlanPrice(body: Record<string, unknown>): boolean {
  if (body.priceMode === 'FIXED') {
    return typeof body.priceMinor === 'number' && Number.isSafeInteger(body.priceMinor) &&
      body.priceMinor >= 0 && body.priceMinor <= 2_147_483_647 &&
      body.minimumPriceMinor === null && body.suggestedPriceMinor === null && body.maximumPriceMinor === null
  }
  return body.priceMode === 'FLEXIBLE' && body.priceMinor === null &&
    typeof body.minimumPriceMinor === 'number' && Number.isSafeInteger(body.minimumPriceMinor) && body.minimumPriceMinor >= 1 &&
    typeof body.suggestedPriceMinor === 'number' && Number.isSafeInteger(body.suggestedPriceMinor) &&
    body.suggestedPriceMinor >= body.minimumPriceMinor &&
    typeof body.maximumPriceMinor === 'number' && Number.isSafeInteger(body.maximumPriceMinor) &&
    body.maximumPriceMinor >= body.suggestedPriceMinor && body.maximumPriceMinor <= 2_147_483_647
}

function validMembershipPlanOffer(body: Record<string, unknown>): boolean {
  if (body.offerKind === 'STANDARD') return body.foundingCapacity === null
  if (body.offerKind !== 'FOUNDING' ||
      typeof body.foundingCapacity !== 'number' || !Number.isSafeInteger(body.foundingCapacity) ||
      body.foundingCapacity < 1 || body.foundingCapacity > 2_147_483_647) return false
  if (body.priceMode === 'FIXED') {
    return typeof body.priceMinor === 'number' && Number.isSafeInteger(body.priceMinor) &&
      body.priceMinor >= 1 && body.priceMinor <= 2_147_483_647
  }
  return body.priceMode === 'FLEXIBLE' && body.priceMinor === null
}

function parseMembershipPlanAuditInput(value: unknown): MembershipPlanAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'planVersion', 'status', 'visibility', 'occurredAt', 'name', 'tier', 'billingInterval', 'priceMode', 'priceMinor', 'minimumPriceMinor', 'suggestedPriceMinor', 'maximumPriceMinor', 'offerKind', 'foundingCapacity', 'currency'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_MEMBERSHIP_PLAN_AUDIT')
  }
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    body.eventId !== 'evt_mpl_created_' + body.planId ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    body.planVersion !== 1 || body.status !== 'DRAFT' || body.visibility !== 'PRIVATE' ||
    typeof body.occurredAt !== 'string' || !body.occurredAt || Number.isNaN(Date.parse(body.occurredAt)) ||
    typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 120 ||
    typeof body.tier !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(body.tier) ||
    (body.billingInterval !== 'MONTHLY' && body.billingInterval !== 'YEARLY') ||
    !validMembershipPlanPrice(body) ||
    !validMembershipPlanOffer(body) ||
    typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_AUDIT')
  return body as MembershipPlanAuditInput
}



function parseCouponOperationAuditInput(value: unknown): CouponOperationAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_COUPON_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set([
    'eventId', 'targetType', 'targetId', 'couponId', 'couponVersion', 'operation',
    'issuerType', 'productType', 'scopeRef', 'currency', 'discountMethod', 'discountValue',
    'subtotalMinor', 'discountMinor', 'marketCode', 'orderId', 'occurredAt',
  ])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_COUPON_AUDIT')
  }
  const definitionOperation = ['CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'REVOKED'].includes(String(body.operation))
  const reservationOperation = ['RESERVED', 'ORDER_ATTACHED', 'REDEEMED', 'RELEASED', 'EXPIRED', 'REFUND_NO_RESTORE', 'DISPUTE_NO_RESTORE'].includes(String(body.operation))
  if (
    (!definitionOperation && !reservationOperation) ||
    (body.targetType !== (definitionOperation ? 'Coupon' : 'CouponReservation')) ||
    typeof body.targetId !== 'string' ||
    !(definitionOperation ? /^cpc_[a-f0-9]{32}$/.test(body.targetId) : /^cpr_[a-f0-9]{32}$/.test(body.targetId)) ||
    typeof body.couponId !== 'string' || !/^cpc_[a-f0-9]{32}$/.test(body.couponId) ||
    !Number.isSafeInteger(body.couponVersion) || (body.couponVersion as number) < 1 ||
    (body.issuerType !== 'CREATOR' && body.issuerType !== 'PLATFORM' && body.issuerType !== null) ||
    (body.productType !== 'MEMBERSHIP_PLAN' && body.productType !== 'SINGLE_ARTICLE') ||
    typeof body.scopeRef !== 'string' || body.scopeRef.length < 1 || body.scopeRef.length > 256 ||
    typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
    (body.discountMethod !== 'FIXED_AMOUNT' && body.discountMethod !== 'PERCENT_BPS') ||
    !Number.isSafeInteger(body.discountValue) || (body.discountValue as number) < 1 ||
    (body.subtotalMinor !== null && (!Number.isSafeInteger(body.subtotalMinor) || (body.subtotalMinor as number) < 1)) ||
    (body.discountMinor !== null && (!Number.isSafeInteger(body.discountMinor) || (body.discountMinor as number) < 1)) ||
    (body.marketCode !== null && (typeof body.marketCode !== 'string' || !/^[A-Z]{2}(-[A-Z0-9]{1,8})?$/.test(body.marketCode))) ||
    (body.orderId !== null && (typeof body.orderId !== 'string' || !resourceIdPattern.test(body.orderId))) ||
    typeof body.occurredAt !== 'string' || Number.isNaN(Date.parse(body.occurredAt)) ||
    (reservationOperation && body.operation === 'RESERVED' && (body.subtotalMinor === null || body.discountMinor === null || body.marketCode === null)) ||
    (reservationOperation && ['REFUND_NO_RESTORE', 'DISPUTE_NO_RESTORE'].includes(String(body.operation)) && body.orderId === null) ||
    (definitionOperation && body.issuerType === null)
  ) throw new Error('INVALID_COUPON_AUDIT')
  if (definitionOperation && body.targetId !== body.couponId) throw new Error('INVALID_COUPON_AUDIT')
  if (reservationOperation && body.targetId === body.couponId) throw new Error('INVALID_COUPON_AUDIT')
  return body as CouponOperationAuditInput
}

function parseMembershipPlanUpdateTerms(body: Record<string, unknown>): void {
  if (
    typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 120 ||
    typeof body.tier !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(body.tier) ||
    (body.billingInterval !== 'MONTHLY' && body.billingInterval !== 'YEARLY') ||
    !validMembershipPlanPrice(body) ||
    !validMembershipPlanOffer(body) ||
    typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency) ||
    !Array.isArray(body.benefits) || body.benefits.length > 20 ||
    body.benefits.some((item) => typeof item !== 'string' || item.trim() !== item || item.length < 1 || item.length > 180) ||
    new Set(body.benefits).size !== body.benefits.length ||
    JSON.stringify(body.benefits).length > 8192
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT')
}

function parseMembershipPlanUpdateRequestAuditInput(value: unknown): MembershipPlanUpdateRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_REQUEST_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'expectedVersion', 'idempotencyKey', 'name', 'tier', 'billingInterval', 'priceMode', 'priceMinor', 'minimumPriceMinor', 'suggestedPriceMinor', 'maximumPriceMinor', 'offerKind', 'foundingCapacity', 'currency', 'benefits'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_REQUEST_AUDIT')
  }
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1 ||
    typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.idempotencyKey) ||
    body.eventId !== 'evt_mpl_update_requested_' + body.planId + '_' + body.idempotencyKey
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_REQUEST_AUDIT')
  parseMembershipPlanUpdateTerms(body)
  return body as MembershipPlanUpdateRequestAuditInput
}

function parseMembershipPlanLifecycleRequestAuditInput(value: unknown): MembershipPlanLifecycleRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_REQUEST_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'expectedVersion', 'action', 'requestedStatus', 'requestedVisibility'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_REQUEST_AUDIT')
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1 ||
    (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'retire') ||
    body.requestedStatus !== (body.action === 'pause' ? 'PAUSED' : body.action === 'resume' ? 'ACTIVE' : 'RETIRED') ||
    body.requestedVisibility !== (body.action === 'resume' ? 'PUBLIC' : 'PRIVATE') ||
    body.eventId !== 'evt_mpl_lifecycle_requested_' + body.action + '_' + body.planId + '_v' + body.expectedVersion
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_REQUEST_AUDIT')
  return body as MembershipPlanLifecycleRequestAuditInput
}

function parseMembershipPlanLifecycleAuditInput(value: unknown): MembershipPlanLifecycleAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'expectedVersion', 'planVersion', 'action', 'status', 'visibility', 'version', 'occurredAt'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_AUDIT')
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1 ||
    typeof body.planVersion !== 'number' || !Number.isSafeInteger(body.planVersion) || body.planVersion < 1 ||
    (body.action !== 'pause' && body.action !== 'resume' && body.action !== 'retire') ||
    body.status !== (body.action === 'pause' ? 'PAUSED' : body.action === 'resume' ? 'ACTIVE' : 'RETIRED') ||
    body.visibility !== (body.action === 'resume' ? 'PUBLIC' : 'PRIVATE') ||
    typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version !== body.expectedVersion + 1 ||
    body.eventId !== 'evt_mpl_plan_' + (body.action === 'pause' ? 'paused' : body.action === 'resume' ? 'activated' : 'retired') + '_' + body.planId + '_v' + body.version ||
    typeof body.occurredAt !== 'string' || !body.occurredAt || Number.isNaN(Date.parse(body.occurredAt))
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_LIFECYCLE_AUDIT')
  return body as MembershipPlanLifecycleAuditInput
}

function parseMembershipPlanUpdateAuditInput(value: unknown): MembershipPlanUpdateAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'expectedVersion', 'planVersion', 'status', 'visibility', 'version', 'occurredAt', 'name', 'tier', 'billingInterval', 'priceMode', 'priceMinor', 'minimumPriceMinor', 'suggestedPriceMinor', 'maximumPriceMinor', 'offerKind', 'foundingCapacity', 'currency', 'benefits'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT')
  }
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1 ||
    typeof body.planVersion !== 'number' || !Number.isSafeInteger(body.planVersion) || body.planVersion < 2 ||
    (body.status !== 'DRAFT' && body.status !== 'ACTIVE' && body.status !== 'PAUSED') ||
    (body.visibility !== 'PRIVATE' && body.visibility !== 'PUBLIC') ||
    typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version !== body.expectedVersion + 1 ||
    body.eventId !== 'evt_mpl_updated_' + body.planId + '_v' + body.version ||
    typeof body.occurredAt !== 'string' || !body.occurredAt || Number.isNaN(Date.parse(body.occurredAt))
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT')
  parseMembershipPlanUpdateTerms(body)
  return body as MembershipPlanUpdateAuditInput
}

function parseMembershipPlanPublishAuditInput(value: unknown): MembershipPlanPublishAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'planVersion', 'status', 'visibility', 'version', 'occurredAt', 'name', 'tier', 'billingInterval', 'priceMode', 'priceMinor', 'minimumPriceMinor', 'suggestedPriceMinor', 'maximumPriceMinor', 'offerKind', 'foundingCapacity', 'currency'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_AUDIT')
  }
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.planVersion !== 'number' || !Number.isSafeInteger(body.planVersion) || body.planVersion < 1 ||
    body.status !== 'ACTIVE' || body.visibility !== 'PUBLIC' ||
    typeof body.version !== 'number' || !Number.isSafeInteger(body.version) || body.version < 2 ||
    body.eventId !== 'evt_mpl_published_' + body.planId + '_v' + body.version ||
    typeof body.occurredAt !== 'string' || !body.occurredAt || Number.isNaN(Date.parse(body.occurredAt)) ||
    typeof body.name !== 'string' || body.name.trim().length < 1 || body.name.length > 120 ||
    typeof body.tier !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(body.tier) ||
    (body.billingInterval !== 'MONTHLY' && body.billingInterval !== 'YEARLY') ||
    !validMembershipPlanPrice(body) ||
    !validMembershipPlanOffer(body) ||
    typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_AUDIT')
  return body as MembershipPlanPublishAuditInput
}


function parseMembershipPlanPublishRequestAuditInput(value: unknown): MembershipPlanPublishRequestAuditInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_REQUEST_AUDIT')
  const body = value as Record<string, unknown>
  const allowed = new Set(['eventId', 'planId', 'creatorId', 'expectedVersion', 'requestedStatus', 'requestedVisibility'])
  if (Object.keys(body).some((key) => !allowed.has(key)) || Object.keys(body).length !== allowed.size) {
    throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_REQUEST_AUDIT')
  }
  if (
    typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
    typeof body.creatorId !== 'string' || !resourceIdPattern.test(body.creatorId) ||
    typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1 ||
    body.requestedStatus !== 'ACTIVE' || body.requestedVisibility !== 'PUBLIC' ||
    body.eventId !== 'evt_mpl_publish_requested_' + body.planId + '_v' + body.expectedVersion
  ) throw new Error('INVALID_MEMBERSHIP_PLAN_PUBLISH_REQUEST_AUDIT')
  return body as MembershipPlanPublishRequestAuditInput
}

function canonicalAuditJson(value: unknown): string {
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalAuditJson).join(',') + ']'
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
    return '{' + entries.map(([key, entry]) => JSON.stringify(key) + ':' + canonicalAuditJson(entry)).join(',') + '}'
  }
  return JSON.stringify(value)
}

function matchesMembershipPlanMutationRequestAudit(existing: AuditEvent, expected: AuditEvent): boolean {
  const storedActor = existing.actor as unknown as Record<string, unknown>
  const expectedActor = expected.actor as unknown as Record<string, unknown>
  return existing.eventId === expected.eventId &&
    storedActor.actorId === expectedActor.actorId &&
    storedActor.actorType === expectedActor.actorType &&
    storedActor.layer === expectedActor.layer &&
    existing.action === expected.action &&
    existing.targetType === expected.targetType &&
    existing.targetId === expected.targetId &&
    canonicalAuditJson(existing.before) === canonicalAuditJson(expected.before) &&
    canonicalAuditJson(existing.after) === canonicalAuditJson(expected.after)
}

/**
 * The event time is assigned by W06, not sent by W01. An exact semantic retry
 * therefore ignores only the newly generated timestamp and confirms that the
 * first immutable request-intent event is already durable.
 */
async function persistMembershipPlanMutationRequestAudit(env: Env, event: AuditEvent): Promise<Response> {
  let store: AuditEventStore
  let existing: AuditEvent | null
  try {
    store = getW06AuditEventStore(env)
    existing = await store.findByEventId(event.eventId)
  } catch {
    return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
  }
  if (existing) {
    if (!matchesMembershipPlanMutationRequestAudit(existing, event)) return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
    return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: true }, 200)
  }
  try {
    await store.append(event)
    return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: false }, 201)
  } catch {
    try {
      const raced = await store.findByEventId(event.eventId)
      if (raced && matchesMembershipPlanMutationRequestAudit(raced, event)) {
        return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: true }, 200)
      }
    } catch {
      // Keep the mutation closed if the durable result remains uncertain.
    }
    return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
  }
}

async function findAuditEvent(store: AuditEventStore, eventId: string): Promise<AuditEvent | null> {
  return store.findByEventId(eventId)
}

function sameTimestampAtPostgresDriverPrecision(left: string, right: string): boolean {
  const leftMilliseconds = Date.parse(left)
  const rightMilliseconds = Date.parse(right)
  return Number.isFinite(leftMilliseconds) && leftMilliseconds === rightMilliseconds
}

function matchesImmutableAuditEvent(existing: AuditEvent, expected: AuditEvent): boolean {
  const storedActor = existing.actor as unknown as Record<string, unknown>
  const expectedActor = expected.actor as unknown as Record<string, unknown>
  return existing.eventId === expected.eventId &&
    storedActor.actorId === expectedActor.actorId &&
    storedActor.actorType === expectedActor.actorType &&
    storedActor.layer === expectedActor.layer &&
    existing.action === expected.action &&
    existing.targetType === expected.targetType &&
    existing.targetId === expected.targetId &&
    canonicalAuditJson(existing.before) === canonicalAuditJson(expected.before) &&
    canonicalAuditJson(existing.after) === canonicalAuditJson(expected.after) &&
    sameTimestampAtPostgresDriverPrecision(existing.occurredAt, expected.occurredAt)
}

async function persistImmutableAuditEvent(env: Env, event: AuditEvent): Promise<Response> {
  let store: AuditEventStore
  let existing: AuditEvent | null
  try {
    store = getW06AuditEventStore(env)
    existing = await findAuditEvent(store, event.eventId)
  } catch {
    return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
  }
  if (existing) {
    if (!matchesImmutableAuditEvent(existing, event)) return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
    return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: true }, 200)
  }

  try {
    await store.append(event)
    return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: false }, 201)
  } catch {
    // A concurrent retry may have won the unique event_id insert. Confirm the
    // durable row before treating this request as an idempotent success.
    try {
      const raced = await findAuditEvent(store, event.eventId)
      if (raced && matchesImmutableAuditEvent(raced, event)) {
        return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId, replayed: true }, 200)
      }
    } catch {
      // Keep the response closed if the durable outcome cannot be confirmed.
    }
    return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
  }
}

/**
 * Coupon intent retries preserve the first durable event timestamp while
 * requiring actor, operation, target and every commercial term to match.
 */
async function persistIdempotentCouponOperationAudit(env: Env, event: AuditEvent): Promise<Response> {
  let store: AuditEventStore
  try {
    store = getW06AuditEventStore(env)
    const existing = await findAuditEvent(store, event.eventId)
    if (existing) {
      const expected = { ...event, occurredAt: existing.occurredAt }
      if (!matchesImmutableAuditEvent(existing, expected)) return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
      return json({
        eventId: event.eventId, action: event.action, targetType: event.targetType,
        targetId: event.targetId, occurredAt: existing.occurredAt, replayed: true,
      }, 200)
    }
  } catch {
    return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
  }
  try {
    await store.append(event)
    return json({
      eventId: event.eventId, action: event.action, targetType: event.targetType,
      targetId: event.targetId, occurredAt: event.occurredAt, replayed: false,
    }, 201)
  } catch {
    try {
      const raced = await findAuditEvent(store, event.eventId)
      if (raced && raced.reason === event.reason && matchesImmutableAuditEvent(raced, { ...event, occurredAt: raced.occurredAt })) {
        return json({
          eventId: event.eventId, action: event.action, targetType: event.targetType,
          targetId: event.targetId, occurredAt: raced.occurredAt, replayed: true,
        }, 200)
      }
    } catch {
      // Keep the request closed if the durable outcome is unknown.
    }
    return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
  }
}

/**
 * Wallet status audit retries preserve the first durable timestamp and require
 * every state/version/reason/actor fact to match the original immutable event.
 */
async function persistIdempotentWalletAccountStatusAudit(env: Env, event: AuditEvent): Promise<Response> {
  let store: AuditEventStore
  try {
    store = getW06AuditEventStore(env)
    const existing = await findAuditEvent(store, event.eventId)
    if (existing) {
      if (existing.reason !== event.reason ||
          !matchesImmutableAuditEvent(existing, { ...event, occurredAt: existing.occurredAt })) {
        return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
      }
      return json({
        eventId: event.eventId, action: event.action, targetType: event.targetType,
        targetId: event.targetId, occurredAt: existing.occurredAt, replayed: true,
      }, 200)
    }
  } catch {
    return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
  }
  try {
    await store.append(event)
    return json({
      eventId: event.eventId, action: event.action, targetType: event.targetType,
      targetId: event.targetId, occurredAt: event.occurredAt, replayed: false,
    }, 201)
  } catch {
    try {
      const raced = await findAuditEvent(store, event.eventId)
      if (raced && raced.reason === event.reason &&
          matchesImmutableAuditEvent(raced, { ...event, occurredAt: raced.occurredAt })) {
        return json({
          eventId: event.eventId, action: event.action, targetType: event.targetType,
          targetId: event.targetId, occurredAt: raced.occurredAt, replayed: true,
        }, 200)
      }
    } catch {
      // A durable outcome that cannot be confirmed is never acknowledged.
    }
    return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
  }
}

/**
 * The request audit is keyed by the caller's idempotency-derived attempt ID.
 * Retries may arrive with a later wall-clock timestamp; preserve the first
 * durable timestamp while requiring every business field and actor to match.
 */
async function persistIdempotentSubscriptionPlanChangeRequestAudit(
  env: Env,
  event: AuditEvent,
): Promise<Response> {
  let store: AuditEventStore
  let existing: AuditEvent | null
  try {
    store = getW06AuditEventStore(env)
    existing = await findAuditEvent(store, event.eventId)
  } catch {
    return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
  }
  if (!existing) return persistImmutableAuditEvent(env, event)
  const stable = { ...event, occurredAt: existing.occurredAt }
  if (!matchesImmutableAuditEvent(existing, stable)) {
    return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
  }
  return json({
    eventId: event.eventId,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    replayed: true,
  }, 200)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      await enforceRateLimit(request, env)
    } catch (error) {
      if (error instanceof ModerationRuntimeError && error.code === 'RATE_LIMITED') {
        return json({ error: { code: 'RATE_LIMITED', message: 'Too many requests', details: { retryAfter: 60 } }, requestId: canonicalRequestId() }, 429)
      }
      throw error
    }
    const url = new URL(request.url)

    if (url.pathname === '/health' && request.method === 'GET') {
      return json({ service: 'W06', status: 'ok', auditPersistence: 'enabled', moderationRuntime: 'enabled' })
    }

    if (request.method === 'POST' && url.pathname === '/reports') {
      try {
        const principal = requireW01Transport(request)
        const permission = principal.layer
        if (!/^L[0-8]$/.test(permission) || Number(permission.slice(1)) < 2) {
          throw new ReportRuntimeError('PERMISSION_DENIED', 403)
        }
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!idempotencyKey) throw new ReportRuntimeError('PRECONDITION_REQUIRED', 428)
        let body: unknown
        try { body = await request.json() } catch { throw new ReportRuntimeError('VALIDATION_FAILED', 400) }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ReportRuntimeError('VALIDATION_FAILED', 400)
        const input = body as Record<string, unknown>
        const targetType = input.targetType
        const targetId = input.targetId
        const reasonCode = input.reasonCode
        const description = input.description
        const evidenceRefs = input.evidenceRefs
        if (
          (targetType !== 'content' && targetType !== 'comment' && targetType !== 'creator' && targetType !== 'media' && targetType !== 'profile') ||
          typeof targetId !== 'string' ||
          typeof reasonCode !== 'string' ||
          (description !== undefined && typeof description !== 'string') ||
          (evidenceRefs !== undefined && (!Array.isArray(evidenceRefs) || evidenceRefs.some((value) => typeof value !== 'string')))
        ) throw new ReportRuntimeError('VALIDATION_FAILED', 400)
        const result = await createReport(getW06ModerationReportWriteStore(env), {
          actorUserId: principal.userId,
          targetType,
          targetId,
          reasonCode,
          ...(description !== undefined ? { description } : {}),
          ...(evidenceRefs !== undefined ? { evidenceRefs: evidenceRefs as string[] } : {}),
          idempotencyKey,
          requestId: principal.requestId,
          correlationId: principal.correlationId,
        })
        return json({ data: result, requestId: principal.requestId }, 201)
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
    }

    if (request.method === 'GET' && url.pathname === '/admin/moderation/queue') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('listModerationQueue', principal, request)
        return json({
          ...(await listModerationQueue(
            getW06ModerationQueueReadStore(env),
            principal.userId,
            url.searchParams.get('cursor'),
            url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : null,
          )),
          requestId: principal.requestId,
        })
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
    }

    const caseMatch = /^\/admin\/moderation\/cases\/([^/]+)$/.exec(url.pathname)
    if (request.method === 'GET' && caseMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('getModerationCase', principal, request)
        return json({
          ...(await getModerationCase(getW06ModerationCaseDetailReadStore(env), principal.userId, decodeURIComponent(caseMatch[1]))),
          requestId: principal.requestId,
        })
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/rights-commercial-licenses/submit') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('submitRightsCommercialLicense',principal,request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'own') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).sort().join(',') !== ['contentVersion','effectiveAt','evidenceRefs','expiresAt','licensorRef','rightsBasis','territoryCodes','workRef'].sort().join(',') ||
            typeof body.workRef !== 'string' || !Number.isSafeInteger(body.contentVersion) ||
            typeof body.licensorRef !== 'string' || typeof body.rightsBasis !== 'string' ||
            !Array.isArray(body.territoryCodes) || !Array.isArray(body.evidenceRefs) ||
            typeof body.effectiveAt !== 'string' ||
            (body.expiresAt !== null && typeof body.expiresAt !== 'string')) {
          throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        }
        const normalized = {workRef:body.workRef,contentVersion:Number(body.contentVersion),licensorRef:body.licensorRef,rightsBasis:body.rightsBasis,territoryCodes:body.territoryCodes,effectiveAt:body.effectiveAt,expiresAt:body.expiresAt,evidenceRefs:body.evidenceRefs}
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(normalized)))
        const requestHash = [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('')
        const result = await getW06RightsLicenseLifecycleStore(env).submit({
          requestId:'rlrq_'+crypto.randomUUID().replaceAll('-',''),
          ...normalized,
          applicantUserId:principal.userId,applicantLayer:principal.layer,transportRequestId:principal.requestId,correlationId:principal.correlationId,
          idempotencyKey,
          requestHash,
          now:new Date().toISOString(),
        } as Parameters<ReturnType<typeof getW06RightsLicenseLifecycleStore>['submit']>[0])
        if (!result) throw new RightsLicenseLifecycleError('SERVICE_UNAVAILABLE',503)
        return json({data:result,requestId:principal.requestId},result.replayed?200:201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'GET' && url.pathname === '/admin/rights-commercial-licenses') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewRightsCommercialLicense',principal,request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const rawLimit=url.searchParams.get('limit')
        const limit=rawLimit===null?25:Number(rawLimit)
        const data=await getW06RightsLicenseLifecycleStore(env).listPending(limit)
        return json({data,requestId:principal.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && /^\/admin\/rights-commercial-licenses\/[^/]+\/decision$/.test(url.pathname)) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewRightsCommercialLicense',principal,request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const requestId = decodeURIComponent(url.pathname.split('/')[3])
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!ifMatch) throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const body = await readBoundedAuditJson(request,8192) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).sort().join(',') !== ['decisionId','effectiveAt','evidenceRefs','expectedVersion','expiresAt','outcome','reasonCode'].sort().join(',') ||
            typeof body.decisionId !== 'string' || typeof body.outcome !== 'string' ||
            typeof body.reasonCode !== 'string' || !Array.isArray(body.evidenceRefs) ||
            !Number.isSafeInteger(body.expectedVersion) || typeof body.effectiveAt !== 'string' ||
            (body.expiresAt !== null && typeof body.expiresAt !== 'string')) throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const result = await getW06RightsLicenseLifecycleStore(env).decide({
          requestId,decisionId:body.decisionId,reviewerUserId:principal.userId,reviewerLayer:principal.layer,
          transportRequestId:principal.requestId,correlationId:principal.correlationId,
          outcome:body.outcome as 'APPROVED'|'REJECTED'|'NEEDS_INFORMATION'|'DISPUTED'|'REVOKED'|'EXPIRED',
          reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs as string[],expectedVersion:Number(body.expectedVersion),
          ifMatch,effectiveAt:body.effectiveAt,expiresAt:body.expiresAt as string|null,now:new Date().toISOString(),
        })
        return json({data:result,requestId:principal.requestId},201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && url.pathname === '/internal/rights-commercial-licenses/verify') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId !== 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body = await readBoundedAuditJson(request,8192) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).sort().join(',') !== ['workRef','contentVersion','licensorRef','territoryCode'].sort().join(',') ||
            typeof body.workRef !== 'string' || !Number.isSafeInteger(body.contentVersion) ||
            typeof body.licensorRef !== 'string' || typeof body.territoryCode !== 'string') {
          throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        }
        const result = await getW06RightsLicenseLifecycleStore(env).verify({
          workRef:body.workRef,contentVersion:Number(body.contentVersion),licensorRef:body.licensorRef,
          territoryCode:body.territoryCode,at:new Date().toISOString(),
        })
        return json({data:result,requestId:transport.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    const isD20IpAdmin = (principal: ReturnType<typeof requireW01Transport>) => {
      requireModerationPermission('reviewRightsCommercialLicense',principal,request)
      if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
    }
    const exactD20Keys = (body: Record<string,unknown>, keys: string[]) =>
      Object.keys(body).sort().join(',') === [...keys].sort().join(',')
    const d20Body = async (keys:string[], max=16_384) => {
      const body=await readBoundedAuditJson(request,max) as Record<string,unknown>
      if(!body||typeof body!=='object'||Array.isArray(body)||!exactD20Keys(body,keys))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
      return body
    }
    const d20Idempotency = () => {
      const key=request.headers.get('Idempotency-Key')?.trim()??''
      if(!/^[A-Za-z0-9:_-]{1,128}$/.test(key))throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
      return key
    }
    const d20IfMatch = (expectedVersion:number) => {
      const value=request.headers.get('If-Match')?.trim()??''
      if(!value)throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
      const accepted = new Set(['"v'+expectedVersion+'"','v'+expectedVersion,String(expectedVersion),'"'+expectedVersion+'"','W/"v'+expectedVersion+'"'])
      if(!accepted.has(value))throw new ModerationRuntimeError('PRECONDITION_FAILED',412)
      try {
        const transport = requireW07Transport(request)
        if (transport.userId === 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.reviewRequestId !== 'string' || typeof body.merchantId !== 'string' || typeof body.creatorId !== 'string' || typeof body.marketCode !== 'string' || typeof body.associationVersion !== 'number' || !Number.isSafeInteger(body.associationVersion) || typeof body.declarationVersion !== 'number' || !Number.isSafeInteger(body.declarationVersion) || typeof body.policyVersion !== 'string' || !Array.isArray(body.evidenceRefs) || body.evidenceRefs.length < 1 || body.evidenceRefs.length > 50 || body.evidenceRefs.some(v => typeof v !== 'string' || v.length < 1 || v.length > 512)) throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const result = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).submitRequest({reviewRequestId:body.reviewRequestId,merchantId:body.merchantId,creatorId:body.creatorId,marketCode:body.marketCode,associationVersion:body.associationVersion,declarationVersion:body.declarationVersion,policyVersion:body.policyVersion,applicantUserId:transport.userId,applicantLayer:request.headers.get('X-LuckRead-Principal-Layer')?.trim()??'',requestId:transport.requestId,correlationId:transport.correlationId,evidenceRefs:body.evidenceRefs as string[],now:new Date().toISOString()})
        return json({data:result,requestId:transport.requestId},result.replayed?200:201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && url.pathname === '/internal/merchant-market-reviews/verify-approved-decision') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId !== 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body = await readBoundedAuditJson(request, 8192) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.decisionId !== 'string' || typeof body.creatorId !== 'string' ||
          typeof body.merchantId !== 'string' || typeof body.marketCode !== 'string' ||
          typeof body.associationVersion !== 'number' || !Number.isSafeInteger(body.associationVersion) ||
          typeof body.declarationVersion !== 'number' || !Number.isSafeInteger(body.declarationVersion) ||
          typeof body.policyVersion !== 'string') throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const verified = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({
          decisionId:body.decisionId,creatorId:body.creatorId,merchantId:body.merchantId,
          marketCode:body.marketCode,associationVersion:body.associationVersion,
          declarationVersion:body.declarationVersion,policyVersion:body.policyVersion,
          now:new Date().toISOString()
        })
        return json({verified,requestId:transport.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'GET' && url.pathname === '/admin/merchant-market/reviews') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('listMerchantMarketReviews', principal, request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const rawLimit = url.searchParams.get('limit')
        const limit = rawLimit === null ? 25 : Number(rawLimit)
        const data = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        const auditEvent: AuditEvent = {
          eventId: 'evt_market_review_queue_read_' + crypto.randomUUID().replaceAll('-', ''),
          requestId: principal.requestId,
          traceId: principal.correlationId,
          actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
          action: 'merchant.market.review_queue.read',
          targetType: 'MerchantMarketReviewQueue',
          targetId: 'platform',
          before: {},
          after: { limit, returnedCount: data.length },
          occurredAt: new Date().toISOString(),
        }
        await getW06AuditEventStore(env).append(auditEvent)
        return json({data,limit,requestId:principal.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    const marketReviewMatch = /^\/admin\/merchant-market\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && marketReviewMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewMerchantMarket', principal, request)
        const reviewerScope = request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim() ?? ''
        if (reviewerScope !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !ifMatch) throw new ModerationRuntimeError('PRECONDITION_REQUIRED', 428)
        const reviewRequestId = decodeURIComponent(marketReviewMatch[1])
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(reviewRequestId)) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(String(body.outcome)) ||
          typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) ||
          typeof body.reasonCode !== 'string' || !/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode) ||
          !Array.isArray(body.evidenceRefs) || body.evidenceRefs.length > 50 ||
          body.evidenceRefs.some(v => typeof v !== 'string' || v.length > 512) ||
          (body.expiresAt !== null && body.expiresAt !== undefined && typeof body.expiresAt !== 'string')) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const now = new Date().toISOString()
        const canonical = JSON.stringify({outcome:body.outcome,expectedVersion:body.expectedVersion,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs,expiresAt:body.expiresAt??null})
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))
        const requestHash = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
        const result = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).decide({
          reviewRequestId,reviewerUserId:principal.userId,reviewerLayer:principal.layer,
          reviewerScope,decisionId:'mmrd_'+crypto.randomUUID().replaceAll('-',''),
          outcome:body.outcome as 'APPROVED'|'REJECTED'|'NEEDS_INFORMATION'|'REVOKED',reasonCode:body.reasonCode,
          evidenceRefs:body.evidenceRefs as string[],expectedVersion:body.expectedVersion,ifMatch,idempotencyKey,requestHash,
          requestId:principal.requestId,correlationId:principal.correlationId,effectiveAt:now,
          expiresAt:body.expiresAt===undefined?null:body.expiresAt as string|null,now,
          idempotencyExpiresAt:new Date(Date.now()+86400000).toISOString()
        })
        return json({data:result,requestId:principal.requestId},result.replayed?200:201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }


    if (request.method === 'POST' && url.pathname === '/internal/jurisdiction-policy-reviews/submit') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId === 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        const tuple = body as unknown as PolicyReviewTuple
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.policyId !== 'string' || typeof body.policyVersion !== 'number' ||
          typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
          typeof body.transactionType !== 'string' || typeof body.policyHash !== 'string' ||
          typeof body.reviewRequestId !== 'string' || !Array.isArray(body.evidenceRefs) ||
          !validPolicyEvidenceRefs(body.evidenceRefs) || body.evidenceRefs.length < 1) {
          throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        }
        const result = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).submit({
          ...tuple,
          reviewRequestId: body.reviewRequestId,
          applicantUserId: transport.userId,
          evidenceRefs: body.evidenceRefs as PolicyEvidenceRef[],
          requestId: transport.requestId,
          correlationId: transport.correlationId,
          now: new Date().toISOString(),
        })
        return json({ data: result, requestId: transport.requestId }, result.replayed ? 200 : 201)
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && url.pathname === '/internal/jurisdiction-policy-reviews/verify-approved-decision') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId !== 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const body = await readBoundedAuditJson(request, 8192) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.policyId !== 'string' || typeof body.policyVersion !== 'number' ||
          typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
          typeof body.transactionType !== 'string' || typeof body.policyHash !== 'string' ||
          typeof body.decisionId !== 'string') throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const verified = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({
          policyId: body.policyId,
          policyVersion: body.policyVersion,
          marketCode: body.marketCode,
          productType: body.productType as PolicyReviewTuple['productType'],
          transactionType: body.transactionType as PolicyReviewTuple['transactionType'],
          policyHash: body.policyHash,
          decisionId: body.decisionId,
          now: new Date().toISOString(),
        })
        return json({ verified, requestId: transport.requestId })
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'GET' && url.pathname === '/admin/jurisdiction-policy/reviews') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('listJurisdictionPolicyReviews', principal, request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const rawLimit = url.searchParams.get('limit')
        const limit = rawLimit === null ? 25 : Number(rawLimit)
        const data = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        await getW06AuditEventStore(env).append({
          eventId: 'evt_jurisdiction_policy_review_queue_read_' + crypto.randomUUID().replaceAll('-', ''),
          requestId: principal.requestId,
          traceId: principal.correlationId,
          actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
          action: 'jurisdiction.policy.review_queue.read',
          targetType: 'JurisdictionPolicyReviewQueue',
          targetId: 'platform',
          before: {},
          after: { limit, returnedCount: data.length },
          occurredAt: new Date().toISOString(),
        })
        return json({ data, limit, requestId: principal.requestId })
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    const policyReviewMatch = /^\/admin\/jurisdiction-policy\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && policyReviewMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewJurisdictionPolicy', principal, request)
        const reviewerScope = request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim() ?? ''
        if (reviewerScope !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !ifMatch) throw new ModerationRuntimeError('PRECONDITION_REQUIRED', 428)
        const reviewRequestId = decodeURIComponent(policyReviewMatch[1])
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['APPROVED', 'REJECTED', 'NEEDS_INFORMATION', 'REVOKED'].includes(String(body.outcome)) ||
          typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) ||
          typeof body.reasonCode !== 'string' || !/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode) ||
          !Array.isArray(body.evidenceRefs) || !validPolicyEvidenceRefs(body.evidenceRefs, body.outcome === 'APPROVED')) {
          throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        }
        const now = new Date().toISOString()
        const canonical = JSON.stringify({
          outcome: body.outcome,
          expectedVersion: body.expectedVersion,
          reasonCode: body.reasonCode,
          evidenceRefs: body.evidenceRefs,
        })
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))
        const requestHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        const result = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).decide({
          reviewRequestId,
          reviewerUserId: principal.userId,
          reviewerScope,
          decisionId: 'jprd_' + crypto.randomUUID().replaceAll('-', ''),
          outcome: body.outcome as 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION' | 'REVOKED',
          reasonCode: body.reasonCode,
          evidenceRefs: body.evidenceRefs as PolicyEvidenceRef[],
          expectedVersion: body.expectedVersion,
          ifMatch,
          idempotencyKey,
          requestHash,
          requestId: principal.requestId,
          correlationId: principal.correlationId,
          now,
          idempotencyExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        })
        return json({ data: result, requestId: principal.requestId }, result.replayed ? 200 : 201)
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }


    if (request.method === 'POST' && url.pathname === '/internal/provider-capability-reviews/submit') {
      try {
        const transport=requireW07Transport(request)
        if(transport.userId==='W07')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body=await readBoundedAuditJson(request,16384) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.providerId!=='string'||typeof body.capabilityType!=='string'||typeof body.marketCode!=='string'||typeof body.providerReference!=='string'||typeof body.reviewRequestId!=='string'||!Array.isArray(body.evidenceRefs))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const result=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).submit({providerId:body.providerId,capabilityType:body.capabilityType as ProviderCapabilityTuple['capabilityType'],marketCode:body.marketCode,providerReference:body.providerReference,reviewRequestId:body.reviewRequestId,applicantUserId:transport.userId,evidenceRefs:body.evidenceRefs as string[],requestId:transport.requestId,correlationId:transport.correlationId,now:new Date().toISOString()})
        return json({data:result,requestId:transport.requestId},result.replayed?200:201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&url.pathname==='/internal/provider-capability-reviews/verify-approved-decision'){
      try{
        const transport=requireW07Transport(request);if(transport.userId!=='W07')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body=await readBoundedAuditJson(request,8192) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.providerId!=='string'||typeof body.capabilityType!=='string'||typeof body.marketCode!=='string'||typeof body.providerReference!=='string'||typeof body.decisionId!=='string')throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const verified=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({providerId:body.providerId,capabilityType:body.capabilityType as ProviderCapabilityTuple['capabilityType'],marketCode:body.marketCode,providerReference:body.providerReference,decisionId:body.decisionId,now:new Date().toISOString()})
        return json({verified,requestId:transport.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='GET'&&url.pathname==='/admin/provider-capability/reviews'){
      try{
        const principal=requireW01Transport(request);requireModerationPermission('listProviderCapabilityReviews',principal,request)
        if(request.headers.get('X-LuckRead-Authz-Resource-Scope')!=='platform')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const raw=url.searchParams.get('limit'),limit=raw===null?25:Number(raw)
        const data=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        await getW06AuditEventStore(env).append({eventId:'evt_provider_capability_queue_read_'+crypto.randomUUID().replaceAll('-',''),requestId:principal.requestId,traceId:principal.correlationId,actor:{actorId:principal.userId,actorType:'user',layer:principal.layer as AuditEvent['actor']['layer']},action:'provider.capability.review_queue.read',targetType:'ProviderCapabilityReviewQueue',targetId:'platform',before:{},after:{limit,returnedCount:data.length},occurredAt:new Date().toISOString()})
        return json({data,limit,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    const providerReviewMatch=/^\/admin\/provider-capability\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if(request.method==='POST'&&providerReviewMatch){
      try{
        const principal=requireW01Transport(request);requireModerationPermission('reviewProviderCapability',principal,request)
        const reviewerScope=request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim()??'',idempotencyKey=request.headers.get('Idempotency-Key')?.trim()??'',ifMatch=request.headers.get('If-Match')?.trim()??''
        if(reviewerScope!=='platform')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        if(!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)||!ifMatch)throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const reviewRequestId=decodeURIComponent(providerReviewMatch[1]);if(!/^pcr_[A-Za-z0-9_-]{12,100}$/.test(reviewRequestId))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const body=await readBoundedAuditJson(request,16384) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||!['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(String(body.outcome))||typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||typeof body.reasonCode!=='string'||!/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode)||!Array.isArray(body.evidenceRefs)||(body.expiresAt!==null&&body.expiresAt!==undefined&&typeof body.expiresAt!=='string'))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const now=new Date().toISOString(),canonical=JSON.stringify({outcome:body.outcome,expectedVersion:body.expectedVersion,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs,expiresAt:body.expiresAt??null}),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)),requestHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
        const result=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).decide({reviewRequestId,reviewerUserId:principal.userId,reviewerScope,decisionId:'pcrd_'+crypto.randomUUID().replaceAll('-',''),outcome:body.outcome as ProviderCapabilityOutcome,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs as string[],expectedVersion:body.expectedVersion,ifMatch,idempotencyKey,requestHash,requestId:principal.requestId,correlationId:principal.correlationId,now,expiresAt:body.expiresAt===undefined?null:body.expiresAt as string|null,idempotencyExpiresAt:new Date(Date.now()+86400000).toISOString()})
        return json({data:result,requestId:principal.requestId},result.replayed?200:201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }

    const decisionMatch = /^\/admin\/moderation\/cases\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && decisionMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('decideModerationCase', principal, request)
        const body = parseDecision(await request.json())
        const result = await decideModerationCase(getW06ModerationDecisionWriteStore(env), env.W03_CONTENT_MODERATION, {
          reviewerId: principal.userId,
          reviewerLayer: principal.layer,
          caseId: decodeURIComponent(decisionMatch[1]),
          ifMatch: request.headers.get('If-Match'),
          idempotencyKey: request.headers.get('Idempotency-Key'),
          correlationId: principal.correlationId,
          requestId: principal.requestId,
          ...body,
        })
        return json(result, 200)
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
    }


    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-terms-issued') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialTermsIssuedAuditInput
      try { input = parseSubscriptionTrialTermsIssuedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_TERMS_ISSUED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_terms_issued',
        targetType: 'SubscriptionTrialConsent',
        targetId: input.consentId,
        before: { status: 'NONE' },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          trialPeriodDays: input.trialPeriodDays,
          buyerMarketCode: input.buyerMarketCode,
          termsHash: input.termsHash,
          presentedAt: input.presentedAt,
          expiresAt: input.expiresAt,
        },
        occurredAt: input.presentedAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-started') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialStartedAuditInput
      try { input = parseSubscriptionTrialStartedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_STARTED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_started',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: { status: 'NONE' },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'TRIALING',
          trialStartedAt: input.trialStartedAt,
          trialEndsAt: input.trialEndsAt,
          trialPeriodDays: input.trialPeriodDays,
          ...(input.consentId ? {
            consentId: input.consentId,
            termsHash: input.termsHash,
            buyerMarketCode: input.buyerMarketCode,
            acceptanceId: input.acceptanceId,
            consentAcceptedAt: input.consentAcceptedAt,
          } : {}),
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-converted') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialConvertedAuditInput
      try { input = parseSubscriptionTrialConvertedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_CONVERTED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_converted',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'TRIALING',
          trialStartedAt: input.trialStartedAt,
          trialEndsAt: input.trialEndsAt,
        },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'ACTIVE',
          convertedAt: input.convertedAt,
          paidPeriodStartedAt: input.paidPeriodStartedAt,
          paidPeriodEndsAt: input.paidPeriodEndsAt,
          orderId: input.orderId,
          paymentId: input.paymentId,
          cycleId: input.cycleId,
        },
        occurredAt: input.convertedAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-plan-change-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: SubscriptionPlanChangeRequestAuditInput
      try { input = parseSubscriptionPlanChangeRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_CHANGE_REQUEST_AUDIT' }, 400) }
      if (input.subscriberId !== principal.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: input.changeType === 'UPGRADE'
          ? 'subscription.plan_upgrade.requested'
          : input.changeType === 'DOWNGRADE_SCHEDULE'
            ? 'subscription.plan_downgrade.requested'
            : 'subscription.billing_interval_change.requested',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: { expectedEtag: input.expectedEtag },
        after: {
          changeId: input.attemptId,
          targetPlanId: input.targetPlanId,
          changeType: input.changeType,
        },
        occurredAt: input.requestedAt,
      }
      return persistIdempotentSubscriptionPlanChangeRequestAudit(env, event)
    }

    if (request.method === 'POST' && (
      url.pathname === '/internal/audit-events/subscription-plan-change-applied' ||
      url.pathname === '/internal/audit-events/subscription-plan-downgrade-applied'
    )) {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionPlanChangeAppliedAuditInput
      try { input = parseSubscriptionPlanChangeAppliedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_CHANGE_APPLIED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: input.changeType === 'DOWNGRADE'
          ? 'subscription.plan_downgraded'
          : 'subscription.billing_interval_changed',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          planId: input.fromPlanId,
          planVersion: input.fromPlanVersion,
          subscriptionVersion: input.expectedSubscriptionVersion,
        },
        after: {
          subscriberId: input.subscriberId,
          planId: input.toPlanId,
          planVersion: input.toPlanVersion,
          subscriptionVersion: input.appliedSubscriptionVersion,
          changeId: input.changeId,
          changeType: input.changeType,
          effectiveAt: input.effectiveAt,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-plan-upgraded') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionPlanUpgradeAppliedAuditInput
      try { input = parseSubscriptionPlanUpgradeAppliedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_UPGRADE_APPLIED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.plan_upgraded',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          planId: input.fromPlanId,
          planVersion: input.fromPlanVersion,
          subscriptionVersion: input.expectedSubscriptionVersion,
        },
        after: {
          subscriberId: input.subscriberId,
          planId: input.toPlanId,
          planVersion: input.toPlanVersion,
          subscriptionVersion: input.appliedSubscriptionVersion,
          orderId: input.orderId,
          attemptId: input.attemptId,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/group-workspace-operation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: GroupWorkspaceOperationRequestAuditInput
      try { input = parseGroupWorkspaceOperationRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_GROUP_WORKSPACE_OPERATION_AUDIT' }, 400) }
      const actions = {
        WORKSPACE_CREATE: 'organization.group_workspace.create_requested',
        INVITATION_CREATE: 'organization.invitation.create_requested',
        INVITATION_ACCEPT: 'organization.invitation.accept_requested',
        INVITATION_REVOKE: 'organization.invitation.revoke_requested',
        MEMBER_ROLE_CHANGE: 'organization.member.role_change_requested',
        MEMBER_REMOVE: 'organization.member.remove_requested',
        MEMBER_SEAT_ASSIGN: 'organization.member.seat_assign_requested',
        MEMBER_SEAT_TRANSFER: 'organization.member.seat_transfer_requested',
      } as const
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: actions[input.operation],
        targetType: 'GroupWorkspaceOperationRequest',
        targetId: input.eventId,
        before: {},
        after: {
          operation: input.operation,
          organizationId: input.organizationId,
          invitationId: input.invitationId,
          membershipId: input.membershipId,
          targetMembershipId: input.targetMembershipId,
          inviteeSubjectId: input.inviteeSubjectId,
          invitationTokenDigest: input.invitationTokenDigest,
          expectedVersion: input.expectedVersion,
          role: input.role,
          idempotencyKey: input.idempotencyKey,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/commerce-order-created') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      let input: CommerceOrderAuditInput
      try {
        input = parseCommerceOrderAuditInput(await readBoundedAuditJson(request, 4096))
      } catch {
        return json({ error: 'INVALID_COMMERCE_ORDER_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'commerce.order.created',
        targetType: 'Order',
        targetId: input.orderId,
        before: {},
        after: {
          status: input.status,
          version: input.version,
          currency: input.currency,
          subtotalMinor: input.subtotalMinor,
          discountMinor: input.discountMinor,
          taxMinor: input.taxMinor,
          totalMinor: input.totalMinor,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/push-endpoint-mutation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: PushEndpointMutationAuditInput
      try { input = parsePushEndpointMutationAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_PUSH_ENDPOINT_AUDIT' }, 400) }
      if (request.headers.get('Idempotency-Key') !== input.idempotencyKey) return json({ error: 'IDEMPOTENCY_KEY_MISMATCH' }, 409)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'notification.push_endpoint.mutation_requested',
        targetType: 'NotificationPushEndpoint',
        targetId: input.installationId,
        before: {},
        after: {
          operation: input.operation,
          provider: 'expo',
          platform: input.platform,
          permissionStatus: input.permissionStatus,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/notification-preferences-update-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: NotificationPreferencesMutationAuditInput
      try { input = parseNotificationPreferencesMutationAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_NOTIFICATION_PREFERENCES_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'notification.preferences.update_requested',
        targetType: 'Notification',
        targetId: principal.userId,
        before: {},
        after: { preferences: input.preferences },
        occurredAt: new Date().toISOString(),
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/payment-method-revocation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: PaymentMethodRevocationRequestAuditInput
      try { input = parsePaymentMethodRevocationRequestAuditInput(await readBoundedAuditJson(request, 1024)) }
      catch { return json({ error: 'INVALID_PAYMENT_METHOD_REVOCATION_AUDIT' }, 400) }
      if (request.headers.get('Idempotency-Key') !== input.idempotencyKey) return json({ error: 'IDEMPOTENCY_KEY_MISMATCH' }, 409)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'payment_method.revocation_requested',
        targetType: 'PaymentMethod',
        targetId: input.savedPaymentMethodId,
        before: {},
        after: { operation: 'remove_saved_payment_method' },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-created') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      const declaredLength = Number(request.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > 4096) {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_AUDIT' }, 400)
      }
      let input: MembershipPlanAuditInput
      try {
        const bodyText = await request.text()
        if (new TextEncoder().encode(bodyText).byteLength > 4096) throw new Error('INVALID_MEMBERSHIP_PLAN_AUDIT')
        input = parseMembershipPlanAuditInput(JSON.parse(bodyText) as unknown)
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.created',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {},
        after: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: input.status,
          visibility: input.visibility,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }



    if (request.method === 'POST' && url.pathname === '/internal/audit-events/wallet-account-status') {
      let principal: ReturnType<typeof requireW07Transport>
      try {
        principal = requireW07Transport(request)
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
      const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
      if (!/^L[1-8]$/.test(layer)) return json({ error: 'UNAUTHENTICATED' }, 401)

      let body: Record<string, unknown>
      try {
        const parsed = await readBoundedAuditJson(request, 4096)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_WALLET_STATUS_AUDIT')
        body = parsed as Record<string, unknown>
        const allowed = new Set(['eventId', 'accountId', 'expectedStatus', 'expectedVersion', 'nextStatus', 'reasonCode'])
        const statuses = ['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED']
        const transitions: Record<string, string[]> = {
          ACTIVE: ['FROZEN', 'SUSPENDED', 'CLOSED'],
          FROZEN: ['ACTIVE', 'SUSPENDED', 'CLOSED'],
          SUSPENDED: ['ACTIVE', 'CLOSED'],
          CLOSED: [],
        }
        if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key)) ||
            typeof body.eventId !== 'string' || !/^evt_wallet_status_[a-f0-9]{64}$/.test(body.eventId) ||
            typeof body.accountId !== 'string' || !resourceIdPattern.test(body.accountId) ||
            typeof body.expectedStatus !== 'string' || !statuses.includes(body.expectedStatus) ||
            typeof body.nextStatus !== 'string' || !statuses.includes(body.nextStatus) ||
            body.expectedStatus === body.nextStatus || !transitions[body.expectedStatus].includes(body.nextStatus) ||
            !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1 || (body.expectedVersion as number) >= Number.MAX_SAFE_INTEGER ||
            typeof body.reasonCode !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(body.reasonCode)) {
          throw new Error('INVALID_WALLET_STATUS_AUDIT')
        }
      } catch {
        return json({ error: 'INVALID_WALLET_STATUS_AUDIT' }, 400)
      }

      const beforeWalletStatus = body.expectedStatus as string
      const afterWalletStatus = body.nextStatus as string
      const event: AuditEvent = {
        eventId: body.eventId as string,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: principal.userId === 'W07_SYSTEM' ? 'system' : 'user',
          layer: layer as AuditEvent['actor']['layer'],
        },
        action: 'wallet.account_status.changed',
        targetType: 'WalletAccount',
        targetId: body.accountId as string,
        before: {
          status: beforeWalletStatus,
          statusVersion: body.expectedVersion,
        },
        after: {
          status: afterWalletStatus,
          statusVersion: (body.expectedVersion as number) + 1,
        },
        reason: body.reasonCode as string,
        occurredAt: new Date().toISOString(),
      }
      return persistIdempotentWalletAccountStatusAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/coupon-operation') {
      let principal: { userId: string; layer: string; correlationId: string; requestId: string }
      try {
        if (request.headers.get('X-LuckRead-Caller') === 'W07') {
          const w07Principal = requireW07Transport(request)
          const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
          if (!/^L[2-8]$/.test(layer)) throw new ModerationRuntimeError('UNAUTHENTICATED', 401)
          principal = { ...w07Principal, layer }
        } else {
          principal = requireW01Transport(request)
        }
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }

      const declaredLength = Number(request.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > 4096) {
        return json({ error: 'INVALID_COUPON_AUDIT' }, 400)
      }
      let input: CouponOperationAuditInput
      try {
        const bodyText = await request.text()
        if (new TextEncoder().encode(bodyText).byteLength > 4096) throw new Error('INVALID_COUPON_AUDIT')
        input = parseCouponOperationAuditInput(JSON.parse(bodyText) as unknown)
      } catch {
        return json({ error: 'INVALID_COUPON_AUDIT' }, 400)
      }

      const managementOperation = ['CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'REVOKED'].includes(input.operation)
      if (
        (managementOperation && input.issuerType === 'PLATFORM' && !/^L[7-8]$/.test(principal.layer)) ||
        (managementOperation && input.issuerType === 'CREATOR' && !/^L[3-8]$/.test(principal.layer)) ||
        (!managementOperation && !/^L[2-8]$/.test(principal.layer))
      ) return json({ error: 'PERMISSION_DENIED' }, 403)

      const actionByOperation: Record<CouponOperationAuditInput['operation'], string> = {
        CREATED: 'coupon.definition.create_requested',
        REVISED: 'coupon.definition.revise_requested',
        PUBLISHED: 'coupon.definition.publish_requested',
        SUSPENDED: 'coupon.definition.suspend_requested',
        REVOKED: 'coupon.definition.revoke_requested',
        RESERVED: 'coupon.reservation.reserve_requested',
        ORDER_ATTACHED: 'coupon.reservation.order_attach_requested',
        REDEEMED: 'coupon.reservation.redeem_requested',
        RELEASED: 'coupon.reservation.release_requested',
        EXPIRED: 'coupon.reservation.expire_requested',
        REFUND_NO_RESTORE: 'coupon.reservation.refund_no_restore',
        DISPUTE_NO_RESTORE: 'coupon.reservation.dispute_no_restore',
      }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: principal.userId === 'W07_SYSTEM' ? 'system' : 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: actionByOperation[input.operation],
        targetType: input.targetType,
        targetId: input.targetId,
        before: {},
        after: {
          couponId: input.couponId,
          couponVersion: input.couponVersion,
          operation: input.operation,
          issuerType: input.issuerType,
          productType: input.productType,
          scopeRef: input.scopeRef,
          currency: input.currency,
          discountMethod: input.discountMethod,
          discountValue: input.discountValue,
          subtotalMinor: input.subtotalMinor,
          discountMinor: input.discountMinor,
          marketCode: input.marketCode,
          orderId: input.orderId,
        },
        occurredAt: input.occurredAt,
      }
      return persistIdempotentCouponOperationAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-publish-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }
      let input: MembershipPlanPublishRequestAuditInput
      try {
        input = parseMembershipPlanPublishRequestAuditInput(await readBoundedAuditJson(request, 2048))
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_PUBLISH_REQUEST_AUDIT' }, 400)
      }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.publish_requested',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
        },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          requestedStatus: input.requestedStatus,
          requestedVisibility: input.requestedVisibility,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }


    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-lifecycle-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanLifecycleRequestAuditInput
      try { input = parseMembershipPlanLifecycleRequestAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_LIFECYCLE_REQUEST_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId, requestId: principal.requestId, traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.lifecycle_requested', targetType: 'MembershipPlan', targetId: input.planId,
        before: { creatorId: input.creatorId, expectedVersion: input.expectedVersion },
        after: { creatorId: input.creatorId, expectedVersion: input.expectedVersion, action: input.action,
          requestedStatus: input.requestedStatus, requestedVisibility: input.requestedVisibility },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-update-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanUpdateRequestAuditInput
      try { input = parseMembershipPlanUpdateRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_UPDATE_REQUEST_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.update_requested',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: { creatorId: input.creatorId, expectedVersion: input.expectedVersion },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          idempotencyKey: input.idempotencyKey,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
          benefits: input.benefits,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-lifecycle-changed') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanLifecycleAuditInput
      try { input = parseMembershipPlanLifecycleAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_LIFECYCLE_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId, requestId: principal.requestId, traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: input.action === 'pause' ? 'membership.plan.paused' : input.action === 'resume' ? 'membership.plan.activated' : 'membership.plan.retired',
        targetType: 'MembershipPlan', targetId: input.planId,
        before: { creatorId: input.creatorId, planVersion: input.planVersion,
          status: input.action === 'pause' ? 'ACTIVE' : 'PAUSED',
          visibility: input.action === 'pause' ? 'PUBLIC' : 'PRIVATE', version: input.expectedVersion },
        after: { creatorId: input.creatorId, planVersion: input.planVersion,
          status: input.status, visibility: input.visibility, version: input.version },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-updated') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanUpdateAuditInput
      try { input = parseMembershipPlanUpdateAuditInput(await readBoundedAuditJson(request, 6144)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.updated',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          planVersion: input.planVersion - 1,
        },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          planVersion: input.planVersion,
          version: input.version,
          status: input.status,
          visibility: input.visibility,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
          benefits: input.benefits,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-published') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      let input: MembershipPlanPublishAuditInput
      try {
        input = parseMembershipPlanPublishAuditInput(await readBoundedAuditJson(request, 4096))
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_PUBLISH_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.published',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: 'DRAFT',
          visibility: 'PRIVATE',
          version: input.version - 1,
        },
        after: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: input.status,
          visibility: input.visibility,
          version: input.version,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/account-state-changed') {
      let input: AccountStateChangedAuditInput
      try { input = parseAccountStateChangedInput(await request.json()) }
      catch { return json({ error: 'INVALID_AUDIT_EVENT' }, 400) }
      try {
        const event = buildAccountStateChangedAuditEvent(input)
        await getW06AuditEventStore(env).append(event)
        return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId }, 201)
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('INVALID_AUDIT_EVENT:')) return json({ error: 'INVALID_AUDIT_EVENT' }, 400)
        return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/admin-complimentary-grant-requested') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (request.headers.has('Authorization') || request.headers.has('Cookie')) return json({ error: 'PERMISSION_DENIED' }, 403)
      const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
      if (!['L7', 'L8'].includes(layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let value: unknown
      try { value = await readBoundedAuditJson(request, 4096) }
      catch { return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400) }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400)
      const input = value as Record<string, unknown>
      const allowed = new Set(['eventId', 'grantId', 'beneficiaryId', 'creatorId', 'sourceId', 'entitlementKey',
        'resourceScopeType', 'resourceScopeId', 'expiresAt', 'reason', 'idempotencyKey'])
      const textFields = ['eventId', 'grantId', 'beneficiaryId', 'creatorId', 'sourceId', 'entitlementKey',
        'resourceScopeId', 'expiresAt', 'reason', 'idempotencyKey']
      if (Object.keys(input).length !== allowed.size || Object.keys(input).some(key => !allowed.has(key)) ||
          textFields.some(key => typeof input[key] !== 'string' || !(input[key] as string).trim() || (input[key] as string).length > 1024) ||
          input.resourceScopeType !== 'CREATOR' || input.resourceScopeId !== input.creatorId ||
          !Number.isFinite(Date.parse(input.expiresAt as string)) ||
          request.headers.get('Idempotency-Key') !== input.idempotencyKey) {
        return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400)
      }
      const event: AuditEvent = {
        eventId: input.eventId as string,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: transport.userId, actorType: 'admin', layer: layer as 'L7' | 'L8' },
        action: 'membership.entitlement.admin_complimentary.requested',
        targetType: 'EntitlementGrant',
        targetId: input.grantId as string,
        reason: input.reason as string,
        before: {},
        after: {
          beneficiaryId: input.beneficiaryId,
          creatorId: input.creatorId,
          sourceId: input.sourceId,
          entitlementKey: input.entitlementKey,
          resourceScopeType: input.resourceScopeType,
          resourceScopeId: input.resourceScopeId,
          expiresAt: input.expiresAt,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        },
        occurredAt: new Date().toISOString(),
      }
      let store: AuditEventStore
      let existing: AuditEvent | null
      try {
        store = getW06AuditEventStore(env)
        existing = await store.findByEventId(event.eventId)
      } catch {
        return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
      }
      if (existing) {
        if (!matchesMembershipPlanMutationRequestAudit(existing, event)) return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
        return json({ eventId: event.eventId, occurredAt: existing.occurredAt, correlationId: existing.traceId, replayed: true }, 200)
      }
      try {
        await store.append(event)
        return json({ eventId: event.eventId, occurredAt: event.occurredAt, correlationId: event.traceId, replayed: false }, 201)
      } catch {
        try {
          const raced = await store.findByEventId(event.eventId)
          if (raced && matchesMembershipPlanMutationRequestAudit(raced, event)) {
            return json({ eventId: event.eventId, occurredAt: raced.occurredAt, correlationId: raced.traceId, replayed: true }, 200)
          }
        } catch {
          // An uncertain audit result must keep the Grant mutation closed.
        }
        return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
      }
    }

    return new Response(null, { status: 404 })
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      await drainModerationOutbox(getW06ModerationDecisionWriteStore(env), env.W03_CONTENT_MODERATION, 10)
    } catch {
      // The next scheduled run retries durable outbox records.
    }
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    await processQueueBatch(batch, async (raw) => {
      try {
        parseEventEnvelopeMetadata(raw)
        const body = raw && typeof raw === 'object'
          ? raw as Record<string, unknown>
          : null
        const auditEventStore = getW06AuditEventStore(env)
        if (body?.eventType === 'user.session.revoked') {
          await consumeSessionRevokedAuditEvent(auditEventStore, raw)
        } else if (typeof body?.eventType === 'string' && body.eventType.startsWith('auth.mfa.')) {
          await consumeMfaAuditEvent(auditEventStore, raw)
        } else {
          await consumeAccountStateChanged(auditEventStore, raw)
        }
      } catch (error) {
        if (error instanceof Error &&
            (error.message === 'INVALID_AUTH_013_EVENT' || error.message === 'INVALID_AUTH_007_MFA_EVENT' || error.message === 'INVALID_AUTH_010_SESSION_EVENT')) {
          throw new QueueTaskFailure('Invalid W06 audit queue event', 'poison', error.message)
        }
        if (error instanceof Error &&
            (error.message === 'MFA_AUDIT_EVENT_IDENTITY_CONFLICT' || error.message === 'SESSION_AUDIT_EVENT_IDENTITY_CONFLICT')) {
          throw new QueueTaskFailure('Conflicting W06 audit event identity', 'permanent', error.message)
        }
        // Unknown/storage failures remain transient; event consumers own validation and idempotency.
        throw error
      }
    })
  },
}
).test(value))throw new ModerationRuntimeError('PRECONDITION_FAILED',412)
    }

    if(request.method==='POST'&&url.pathname==='/admin/ip-rights'){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const body=await d20Body(['ipId','ipType','evidenceRefs'])
        const result=await getW06D20IpRightsAuthorityStore(env).createIpRecord({ipId:String(body.ipId),ipType:String(body.ipType),evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId},201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/[^/]+\/activate$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ipId=decodeURIComponent(url.pathname.split('/')[3]);const body=await d20Body(['expectedVersion','evidenceRef'])
        if(!Number.isSafeInteger(body.expectedVersion))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        d20IfMatch(Number(body.expectedVersion))
        const result=await getW06D20IpRightsAuthorityStore(env).activateIpRecord({ipId,actorRef:principal.userId,expectedVersion:Number(body.expectedVersion),evidenceRef:String(body.evidenceRef),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/[^/]+\/ownership$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ipId=decodeURIComponent(url.pathname.split('/')[3]);const body=await d20Body(['ownershipId','beneficiaryRef','beneficiaryType','ownershipBps','effectiveFrom','effectiveTo','evidenceRef'])
        const result=await getW06D20IpRightsAuthorityStore(env).recordOwnership({ownershipId:String(body.ownershipId),ipId,beneficiaryRef:String(body.beneficiaryRef),beneficiaryType:body.beneficiaryType as 'CREATOR'|'ORGANIZATION'|'CONTRIBUTOR',ownershipBps:Number(body.ownershipBps),effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRef:String(body.evidenceRef),actorRef:principal.userId,idempotencyKey:d20Idempotency(),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId},201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/ownership\/[^/]+\/activate$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ownershipId=decodeURIComponent(url.pathname.split('/')[4]);const body=await d20Body(['expectedVersion','reason'])
        if(!Number.isSafeInteger(body.expectedVersion))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        d20IfMatch(Number(body.expectedVersion))
        const result=await getW06D20IpRightsAuthorityStore(env).activateOwnership({ownershipId,actorRef:principal.userId,expectedVersion:Number(body.expectedVersion),reason:String(body.reason),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/[^/]+\/licenses$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ipId=decodeURIComponent(url.pathname.split('/')[3]);const body=await d20Body(['licenseId','licensorRef','licenseeRef','contractRef','agreementVersion','scope','effectiveFrom','effectiveTo','evidenceRefs'])
        const result=await getW06D20IpRightsAuthorityStore(env).recordLicense({licenseId:String(body.licenseId),ipId,licensorRef:String(body.licensorRef),licenseeRef:String(body.licenseeRef),contractRef:String(body.contractRef),agreementVersion:String(body.agreementVersion),scope:body.scope as {territories:string[];channels:string[];workTypes:string[]},effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,idempotencyKey:d20Idempotency(),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId},201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/licenses\/[^/]+\/activate$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const licenseId=decodeURIComponent(url.pathname.split('/')[4]);const body=await d20Body(['expectedVersion','reason'])
        if(!Number.isSafeInteger(body.expectedVersion))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        d20IfMatch(Number(body.expectedVersion))
        const result=await getW06D20IpRightsAuthorityStore(env).activateLicense({licenseId,actorRef:principal.userId,expectedVersion:Number(body.expectedVersion),reason:String(body.reason),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/[^/]+\/allocation-rules$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ipId=decodeURIComponent(url.pathname.split('/')[3]);const body=await d20Body(['ruleId','ruleVersion','licenseId','agreementVersion','beneficiaryRef','beneficiaryType','kind','basis','shareBps','effectiveFrom','effectiveTo','evidenceRef'])
        const result=await getW06D20IpRightsAuthorityStore(env).recordAllocationRule({ruleId:String(body.ruleId),ruleVersion:Number(body.ruleVersion),ipId,licenseId:String(body.licenseId),agreementVersion:String(body.agreementVersion),beneficiaryRef:String(body.beneficiaryRef),beneficiaryType:String(body.beneficiaryType),kind:body.kind as 'ROYALTY'|'REVENUE_SHARE'|'COMMISSION',basis:String(body.basis),shareBps:Number(body.shareBps),effectiveFrom:String(body.effectiveFrom),effectiveTo:body.effectiveTo as string|null,evidenceRef:String(body.evidenceRef),actorRef:principal.userId,idempotencyKey:d20Idempotency(),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId},201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/allocation-rules\/[^/]+\/[^/]+\/activate$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const parts=url.pathname.split('/');const ruleId=decodeURIComponent(parts[4]);const ruleVersion=Number(parts[5]);const body=await d20Body(['reason'])
        if(!Number.isSafeInteger(ruleVersion)||ruleVersion<1)throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        d20IfMatch(ruleVersion)
        const result=await getW06D20IpRightsAuthorityStore(env).activateAllocationRule({ruleId,ruleVersion,actorRef:principal.userId,reason:String(body.reason),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/[^/]+\/disputes$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const ipId=decodeURIComponent(url.pathname.split('/')[3]);const body=await d20Body(['disputeId','subjectType','subjectRef','reasonCode','evidenceRefs'])
        const result=await getW06D20IpRightsAuthorityStore(env).openDispute({disputeId:String(body.disputeId),ipId,subjectType:body.subjectType as 'IP'|'OWNERSHIP'|'LICENSE'|'ALLOCATION_RULE',subjectRef:String(body.subjectRef),reasonCode:String(body.reasonCode),evidenceRefs:body.evidenceRefs as string[],actorRef:principal.userId,idempotencyKey:d20Idempotency(),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId},201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&/^\/admin\/ip-rights\/disputes\/[^/]+\/resolve$/.test(url.pathname)){
      try{
        const principal=requireW01Transport(request);isD20IpAdmin(principal)
        const disputeId=decodeURIComponent(url.pathname.split('/')[4]);const body=await d20Body(['outcome','expectedVersion','reasonCode','evidenceRef'])
        if(!Number.isSafeInteger(body.expectedVersion))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        d20IfMatch(Number(body.expectedVersion))
        const result=await getW06D20IpRightsAuthorityStore(env).resolveDispute({disputeId,actorRef:principal.userId,expectedVersion:Number(body.expectedVersion),outcome:body.outcome as 'RESOLVED'|'REJECTED',reasonCode:String(body.reasonCode),evidenceRef:String(body.evidenceRef),now:new Date().toISOString()})
        return json({data:result,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&url.pathname==='/internal/ip-rights/authority-snapshot'){
      try{
        const transport=requireW07Transport(request)
        if(transport.userId!=='W07')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body=await d20Body(['ipId','territory','channel','workType','at'])
        const data=await getW06D20IpRightsAuthorityStore(env).getAuthoritySnapshot({ipId:String(body.ipId),territory:String(body.territory),channel:String(body.channel),workType:String(body.workType),at:String(body.at)})
        return json({data,requestId:transport.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }

    if (request.method === 'POST' && url.pathname === '/internal/merchant-market-reviews/submit') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId === 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.reviewRequestId !== 'string' || typeof body.merchantId !== 'string' || typeof body.creatorId !== 'string' || typeof body.marketCode !== 'string' || typeof body.associationVersion !== 'number' || !Number.isSafeInteger(body.associationVersion) || typeof body.declarationVersion !== 'number' || !Number.isSafeInteger(body.declarationVersion) || typeof body.policyVersion !== 'string' || !Array.isArray(body.evidenceRefs) || body.evidenceRefs.length < 1 || body.evidenceRefs.length > 50 || body.evidenceRefs.some(v => typeof v !== 'string' || v.length < 1 || v.length > 512)) throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const result = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).submitRequest({reviewRequestId:body.reviewRequestId,merchantId:body.merchantId,creatorId:body.creatorId,marketCode:body.marketCode,associationVersion:body.associationVersion,declarationVersion:body.declarationVersion,policyVersion:body.policyVersion,applicantUserId:transport.userId,applicantLayer:request.headers.get('X-LuckRead-Principal-Layer')?.trim()??'',requestId:transport.requestId,correlationId:transport.correlationId,evidenceRefs:body.evidenceRefs as string[],now:new Date().toISOString()})
        return json({data:result,requestId:transport.requestId},result.replayed?200:201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && url.pathname === '/internal/merchant-market-reviews/verify-approved-decision') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId !== 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body = await readBoundedAuditJson(request, 8192) as Record<string,unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.decisionId !== 'string' || typeof body.creatorId !== 'string' ||
          typeof body.merchantId !== 'string' || typeof body.marketCode !== 'string' ||
          typeof body.associationVersion !== 'number' || !Number.isSafeInteger(body.associationVersion) ||
          typeof body.declarationVersion !== 'number' || !Number.isSafeInteger(body.declarationVersion) ||
          typeof body.policyVersion !== 'string') throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const verified = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({
          decisionId:body.decisionId,creatorId:body.creatorId,merchantId:body.merchantId,
          marketCode:body.marketCode,associationVersion:body.associationVersion,
          declarationVersion:body.declarationVersion,policyVersion:body.policyVersion,
          now:new Date().toISOString()
        })
        return json({verified,requestId:transport.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'GET' && url.pathname === '/admin/merchant-market/reviews') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('listMerchantMarketReviews', principal, request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const rawLimit = url.searchParams.get('limit')
        const limit = rawLimit === null ? 25 : Number(rawLimit)
        const data = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        const auditEvent: AuditEvent = {
          eventId: 'evt_market_review_queue_read_' + crypto.randomUUID().replaceAll('-', ''),
          requestId: principal.requestId,
          traceId: principal.correlationId,
          actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
          action: 'merchant.market.review_queue.read',
          targetType: 'MerchantMarketReviewQueue',
          targetId: 'platform',
          before: {},
          after: { limit, returnedCount: data.length },
          occurredAt: new Date().toISOString(),
        }
        await getW06AuditEventStore(env).append(auditEvent)
        return json({data,limit,requestId:principal.requestId})
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    const marketReviewMatch = /^\/admin\/merchant-market\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && marketReviewMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewMerchantMarket', principal, request)
        const reviewerScope = request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim() ?? ''
        if (reviewerScope !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !ifMatch) throw new ModerationRuntimeError('PRECONDITION_REQUIRED', 428)
        const reviewRequestId = decodeURIComponent(marketReviewMatch[1])
        if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(reviewRequestId)) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(String(body.outcome)) ||
          typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) ||
          typeof body.reasonCode !== 'string' || !/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode) ||
          !Array.isArray(body.evidenceRefs) || body.evidenceRefs.length > 50 ||
          body.evidenceRefs.some(v => typeof v !== 'string' || v.length > 512) ||
          (body.expiresAt !== null && body.expiresAt !== undefined && typeof body.expiresAt !== 'string')) throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const now = new Date().toISOString()
        const canonical = JSON.stringify({outcome:body.outcome,expectedVersion:body.expectedVersion,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs,expiresAt:body.expiresAt??null})
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical))
        const requestHash = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
        const result = await createPostgresMerchantMarketReviewStore(getW06ModerationPostgresPool(env)).decide({
          reviewRequestId,reviewerUserId:principal.userId,reviewerLayer:principal.layer,
          reviewerScope,decisionId:'mmrd_'+crypto.randomUUID().replaceAll('-',''),
          outcome:body.outcome as 'APPROVED'|'REJECTED'|'NEEDS_INFORMATION'|'REVOKED',reasonCode:body.reasonCode,
          evidenceRefs:body.evidenceRefs as string[],expectedVersion:body.expectedVersion,ifMatch,idempotencyKey,requestHash,
          requestId:principal.requestId,correlationId:principal.correlationId,effectiveAt:now,
          expiresAt:body.expiresAt===undefined?null:body.expiresAt as string|null,now,
          idempotencyExpiresAt:new Date(Date.now()+86400000).toISOString()
        })
        return json({data:result,requestId:principal.requestId},result.replayed?200:201)
      } catch(error) { return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }


    if (request.method === 'POST' && url.pathname === '/internal/jurisdiction-policy-reviews/submit') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId === 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        const tuple = body as unknown as PolicyReviewTuple
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.policyId !== 'string' || typeof body.policyVersion !== 'number' ||
          typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
          typeof body.transactionType !== 'string' || typeof body.policyHash !== 'string' ||
          typeof body.reviewRequestId !== 'string' || !Array.isArray(body.evidenceRefs) ||
          !validPolicyEvidenceRefs(body.evidenceRefs) || body.evidenceRefs.length < 1) {
          throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        }
        const result = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).submit({
          ...tuple,
          reviewRequestId: body.reviewRequestId,
          applicantUserId: transport.userId,
          evidenceRefs: body.evidenceRefs as PolicyEvidenceRef[],
          requestId: transport.requestId,
          correlationId: transport.correlationId,
          now: new Date().toISOString(),
        })
        return json({ data: result, requestId: transport.requestId }, result.replayed ? 200 : 201)
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'POST' && url.pathname === '/internal/jurisdiction-policy-reviews/verify-approved-decision') {
      try {
        const transport = requireW07Transport(request)
        if (transport.userId !== 'W07') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const body = await readBoundedAuditJson(request, 8192) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.policyId !== 'string' || typeof body.policyVersion !== 'number' ||
          typeof body.marketCode !== 'string' || typeof body.productType !== 'string' ||
          typeof body.transactionType !== 'string' || typeof body.policyHash !== 'string' ||
          typeof body.decisionId !== 'string') throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        const verified = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({
          policyId: body.policyId,
          policyVersion: body.policyVersion,
          marketCode: body.marketCode,
          productType: body.productType as PolicyReviewTuple['productType'],
          transactionType: body.transactionType as PolicyReviewTuple['transactionType'],
          policyHash: body.policyHash,
          decisionId: body.decisionId,
          now: new Date().toISOString(),
        })
        return json({ verified, requestId: transport.requestId })
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    if (request.method === 'GET' && url.pathname === '/admin/jurisdiction-policy/reviews') {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('listJurisdictionPolicyReviews', principal, request)
        if (request.headers.get('X-LuckRead-Authz-Resource-Scope') !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const rawLimit = url.searchParams.get('limit')
        const limit = rawLimit === null ? 25 : Number(rawLimit)
        const data = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        await getW06AuditEventStore(env).append({
          eventId: 'evt_jurisdiction_policy_review_queue_read_' + crypto.randomUUID().replaceAll('-', ''),
          requestId: principal.requestId,
          traceId: principal.correlationId,
          actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
          action: 'jurisdiction.policy.review_queue.read',
          targetType: 'JurisdictionPolicyReviewQueue',
          targetId: 'platform',
          before: {},
          after: { limit, returnedCount: data.length },
          occurredAt: new Date().toISOString(),
        })
        return json({ data, limit, requestId: principal.requestId })
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }

    const policyReviewMatch = /^\/admin\/jurisdiction-policy\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && policyReviewMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('reviewJurisdictionPolicy', principal, request)
        const reviewerScope = request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim() ?? ''
        if (reviewerScope !== 'platform') throw new ModerationRuntimeError('PERMISSION_DENIED', 403)
        const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey) || !ifMatch) throw new ModerationRuntimeError('PRECONDITION_REQUIRED', 428)
        const reviewRequestId = decodeURIComponent(policyReviewMatch[1])
        const body = await readBoundedAuditJson(request, 16_384) as Record<string, unknown>
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
          !['APPROVED', 'REJECTED', 'NEEDS_INFORMATION', 'REVOKED'].includes(String(body.outcome)) ||
          typeof body.expectedVersion !== 'number' || !Number.isSafeInteger(body.expectedVersion) ||
          typeof body.reasonCode !== 'string' || !/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode) ||
          !Array.isArray(body.evidenceRefs) || !validPolicyEvidenceRefs(body.evidenceRefs, body.outcome === 'APPROVED')) {
          throw new ModerationRuntimeError('VALIDATION_FAILED', 400)
        }
        const now = new Date().toISOString()
        const canonical = JSON.stringify({
          outcome: body.outcome,
          expectedVersion: body.expectedVersion,
          reasonCode: body.reasonCode,
          evidenceRefs: body.evidenceRefs,
        })
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))
        const requestHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        const result = await createPostgresJurisdictionPolicyReviewStore(getW06ModerationPostgresPool(env)).decide({
          reviewRequestId,
          reviewerUserId: principal.userId,
          reviewerScope,
          decisionId: 'jprd_' + crypto.randomUUID().replaceAll('-', ''),
          outcome: body.outcome as 'APPROVED' | 'REJECTED' | 'NEEDS_INFORMATION' | 'REVOKED',
          reasonCode: body.reasonCode,
          evidenceRefs: body.evidenceRefs as PolicyEvidenceRef[],
          expectedVersion: body.expectedVersion,
          ifMatch,
          idempotencyKey,
          requestHash,
          requestId: principal.requestId,
          correlationId: principal.correlationId,
          now,
          idempotencyExpiresAt: new Date(Date.now() + 86400000).toISOString(),
        })
        return json({ data: result, requestId: principal.requestId }, result.replayed ? 200 : 201)
      } catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
    }


    if (request.method === 'POST' && url.pathname === '/internal/provider-capability-reviews/submit') {
      try {
        const transport=requireW07Transport(request)
        if(transport.userId==='W07')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body=await readBoundedAuditJson(request,16384) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.providerId!=='string'||typeof body.capabilityType!=='string'||typeof body.marketCode!=='string'||typeof body.providerReference!=='string'||typeof body.reviewRequestId!=='string'||!Array.isArray(body.evidenceRefs))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const result=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).submit({providerId:body.providerId,capabilityType:body.capabilityType as ProviderCapabilityTuple['capabilityType'],marketCode:body.marketCode,providerReference:body.providerReference,reviewRequestId:body.reviewRequestId,applicantUserId:transport.userId,evidenceRefs:body.evidenceRefs as string[],requestId:transport.requestId,correlationId:transport.correlationId,now:new Date().toISOString()})
        return json({data:result,requestId:transport.requestId},result.replayed?200:201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='POST'&&url.pathname==='/internal/provider-capability-reviews/verify-approved-decision'){
      try{
        const transport=requireW07Transport(request);if(transport.userId!=='W07')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const body=await readBoundedAuditJson(request,8192) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.providerId!=='string'||typeof body.capabilityType!=='string'||typeof body.marketCode!=='string'||typeof body.providerReference!=='string'||typeof body.decisionId!=='string')throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const verified=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).verifyApprovedDecision({providerId:body.providerId,capabilityType:body.capabilityType as ProviderCapabilityTuple['capabilityType'],marketCode:body.marketCode,providerReference:body.providerReference,decisionId:body.decisionId,now:new Date().toISOString()})
        return json({verified,requestId:transport.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    if(request.method==='GET'&&url.pathname==='/admin/provider-capability/reviews'){
      try{
        const principal=requireW01Transport(request);requireModerationPermission('listProviderCapabilityReviews',principal,request)
        if(request.headers.get('X-LuckRead-Authz-Resource-Scope')!=='platform')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        const raw=url.searchParams.get('limit'),limit=raw===null?25:Number(raw)
        const data=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).listPending(limit)
        await getW06AuditEventStore(env).append({eventId:'evt_provider_capability_queue_read_'+crypto.randomUUID().replaceAll('-',''),requestId:principal.requestId,traceId:principal.correlationId,actor:{actorId:principal.userId,actorType:'user',layer:principal.layer as AuditEvent['actor']['layer']},action:'provider.capability.review_queue.read',targetType:'ProviderCapabilityReviewQueue',targetId:'platform',before:{},after:{limit,returnedCount:data.length},occurredAt:new Date().toISOString()})
        return json({data,limit,requestId:principal.requestId})
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }
    const providerReviewMatch=/^\/admin\/provider-capability\/reviews\/([^/]+)\/decision$/.exec(url.pathname)
    if(request.method==='POST'&&providerReviewMatch){
      try{
        const principal=requireW01Transport(request);requireModerationPermission('reviewProviderCapability',principal,request)
        const reviewerScope=request.headers.get('X-LuckRead-Authz-Resource-Scope')?.trim()??'',idempotencyKey=request.headers.get('Idempotency-Key')?.trim()??'',ifMatch=request.headers.get('If-Match')?.trim()??''
        if(reviewerScope!=='platform')throw new ModerationRuntimeError('PERMISSION_DENIED',403)
        if(!/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)||!ifMatch)throw new ModerationRuntimeError('PRECONDITION_REQUIRED',428)
        const reviewRequestId=decodeURIComponent(providerReviewMatch[1]);if(!/^pcr_[A-Za-z0-9_-]{12,100}$/.test(reviewRequestId))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const body=await readBoundedAuditJson(request,16384) as Record<string,unknown>
        if(!body||typeof body!=='object'||Array.isArray(body)||!['APPROVED','REJECTED','NEEDS_INFORMATION','REVOKED'].includes(String(body.outcome))||typeof body.expectedVersion!=='number'||!Number.isSafeInteger(body.expectedVersion)||typeof body.reasonCode!=='string'||!/^[A-Z0-9_.:-]{1,128}$/.test(body.reasonCode)||!Array.isArray(body.evidenceRefs)||(body.expiresAt!==null&&body.expiresAt!==undefined&&typeof body.expiresAt!=='string'))throw new ModerationRuntimeError('VALIDATION_FAILED',400)
        const now=new Date().toISOString(),canonical=JSON.stringify({outcome:body.outcome,expectedVersion:body.expectedVersion,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs,expiresAt:body.expiresAt??null}),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical)),requestHash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
        const result=await createPostgresProviderCapabilityReviewStore(getW06ModerationPostgresPool(env)).decide({reviewRequestId,reviewerUserId:principal.userId,reviewerScope,decisionId:'pcrd_'+crypto.randomUUID().replaceAll('-',''),outcome:body.outcome as ProviderCapabilityOutcome,reasonCode:body.reasonCode,evidenceRefs:body.evidenceRefs as string[],expectedVersion:body.expectedVersion,ifMatch,idempotencyKey,requestHash,requestId:principal.requestId,correlationId:principal.correlationId,now,expiresAt:body.expiresAt===undefined?null:body.expiresAt as string|null,idempotencyExpiresAt:new Date(Date.now()+86400000).toISOString()})
        return json({data:result,requestId:principal.requestId},result.replayed?200:201)
      }catch(error){return errorResponse(error,request.headers.get('X-LuckRead-Request-Id')?.trim())}
    }

    const decisionMatch = /^\/admin\/moderation\/cases\/([^/]+)\/decision$/.exec(url.pathname)
    if (request.method === 'POST' && decisionMatch) {
      try {
        const principal = requireW01Transport(request)
        requireModerationPermission('decideModerationCase', principal, request)
        const body = parseDecision(await request.json())
        const result = await decideModerationCase(getW06ModerationDecisionWriteStore(env), env.W03_CONTENT_MODERATION, {
          reviewerId: principal.userId,
          reviewerLayer: principal.layer,
          caseId: decodeURIComponent(decisionMatch[1]),
          ifMatch: request.headers.get('If-Match'),
          idempotencyKey: request.headers.get('Idempotency-Key'),
          correlationId: principal.correlationId,
          requestId: principal.requestId,
          ...body,
        })
        return json(result, 200)
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
    }


    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-terms-issued') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialTermsIssuedAuditInput
      try { input = parseSubscriptionTrialTermsIssuedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_TERMS_ISSUED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_terms_issued',
        targetType: 'SubscriptionTrialConsent',
        targetId: input.consentId,
        before: { status: 'NONE' },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          trialPeriodDays: input.trialPeriodDays,
          buyerMarketCode: input.buyerMarketCode,
          termsHash: input.termsHash,
          presentedAt: input.presentedAt,
          expiresAt: input.expiresAt,
        },
        occurredAt: input.presentedAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-started') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialStartedAuditInput
      try { input = parseSubscriptionTrialStartedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_STARTED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_started',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: { status: 'NONE' },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'TRIALING',
          trialStartedAt: input.trialStartedAt,
          trialEndsAt: input.trialEndsAt,
          trialPeriodDays: input.trialPeriodDays,
          ...(input.consentId ? {
            consentId: input.consentId,
            termsHash: input.termsHash,
            buyerMarketCode: input.buyerMarketCode,
            acceptanceId: input.acceptanceId,
            consentAcceptedAt: input.consentAcceptedAt,
          } : {}),
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-trial-converted') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionTrialConvertedAuditInput
      try { input = parseSubscriptionTrialConvertedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_TRIAL_CONVERTED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.trial_converted',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'TRIALING',
          trialStartedAt: input.trialStartedAt,
          trialEndsAt: input.trialEndsAt,
        },
        after: {
          subscriberId: input.subscriberId,
          creatorId: input.creatorId,
          planId: input.planId,
          planVersion: input.planVersion,
          status: 'ACTIVE',
          convertedAt: input.convertedAt,
          paidPeriodStartedAt: input.paidPeriodStartedAt,
          paidPeriodEndsAt: input.paidPeriodEndsAt,
          orderId: input.orderId,
          paymentId: input.paymentId,
          cycleId: input.cycleId,
        },
        occurredAt: input.convertedAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-plan-change-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: SubscriptionPlanChangeRequestAuditInput
      try { input = parseSubscriptionPlanChangeRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_CHANGE_REQUEST_AUDIT' }, 400) }
      if (input.subscriberId !== principal.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: input.changeType === 'UPGRADE'
          ? 'subscription.plan_upgrade.requested'
          : input.changeType === 'DOWNGRADE_SCHEDULE'
            ? 'subscription.plan_downgrade.requested'
            : 'subscription.billing_interval_change.requested',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: { expectedEtag: input.expectedEtag },
        after: {
          changeId: input.attemptId,
          targetPlanId: input.targetPlanId,
          changeType: input.changeType,
        },
        occurredAt: input.requestedAt,
      }
      return persistIdempotentSubscriptionPlanChangeRequestAudit(env, event)
    }

    if (request.method === 'POST' && (
      url.pathname === '/internal/audit-events/subscription-plan-change-applied' ||
      url.pathname === '/internal/audit-events/subscription-plan-downgrade-applied'
    )) {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionPlanChangeAppliedAuditInput
      try { input = parseSubscriptionPlanChangeAppliedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_CHANGE_APPLIED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: input.changeType === 'DOWNGRADE'
          ? 'subscription.plan_downgraded'
          : 'subscription.billing_interval_changed',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          planId: input.fromPlanId,
          planVersion: input.fromPlanVersion,
          subscriptionVersion: input.expectedSubscriptionVersion,
        },
        after: {
          subscriberId: input.subscriberId,
          planId: input.toPlanId,
          planVersion: input.toPlanVersion,
          subscriptionVersion: input.appliedSubscriptionVersion,
          changeId: input.changeId,
          changeType: input.changeType,
          effectiveAt: input.effectiveAt,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/subscription-plan-upgraded') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      let input: SubscriptionPlanUpgradeAppliedAuditInput
      try { input = parseSubscriptionPlanUpgradeAppliedAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_SUBSCRIPTION_PLAN_UPGRADE_APPLIED_AUDIT' }, 400) }
      if (input.subscriberId !== transport.userId) return json({ error: 'PERMISSION_DENIED' }, 403)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: 'W07', actorType: 'service' },
        action: 'subscription.plan_upgraded',
        targetType: 'Subscription',
        targetId: input.subscriptionId,
        before: {
          subscriberId: input.subscriberId,
          planId: input.fromPlanId,
          planVersion: input.fromPlanVersion,
          subscriptionVersion: input.expectedSubscriptionVersion,
        },
        after: {
          subscriberId: input.subscriberId,
          planId: input.toPlanId,
          planVersion: input.toPlanVersion,
          subscriptionVersion: input.appliedSubscriptionVersion,
          orderId: input.orderId,
          attemptId: input.attemptId,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/group-workspace-operation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: GroupWorkspaceOperationRequestAuditInput
      try { input = parseGroupWorkspaceOperationRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_GROUP_WORKSPACE_OPERATION_AUDIT' }, 400) }
      const actions = {
        WORKSPACE_CREATE: 'organization.group_workspace.create_requested',
        INVITATION_CREATE: 'organization.invitation.create_requested',
        INVITATION_ACCEPT: 'organization.invitation.accept_requested',
        INVITATION_REVOKE: 'organization.invitation.revoke_requested',
        MEMBER_ROLE_CHANGE: 'organization.member.role_change_requested',
        MEMBER_REMOVE: 'organization.member.remove_requested',
        MEMBER_SEAT_ASSIGN: 'organization.member.seat_assign_requested',
        MEMBER_SEAT_TRANSFER: 'organization.member.seat_transfer_requested',
      } as const
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: actions[input.operation],
        targetType: 'GroupWorkspaceOperationRequest',
        targetId: input.eventId,
        before: {},
        after: {
          operation: input.operation,
          organizationId: input.organizationId,
          invitationId: input.invitationId,
          membershipId: input.membershipId,
          targetMembershipId: input.targetMembershipId,
          inviteeSubjectId: input.inviteeSubjectId,
          invitationTokenDigest: input.invitationTokenDigest,
          expectedVersion: input.expectedVersion,
          role: input.role,
          idempotencyKey: input.idempotencyKey,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/commerce-order-created') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      let input: CommerceOrderAuditInput
      try {
        input = parseCommerceOrderAuditInput(await readBoundedAuditJson(request, 4096))
      } catch {
        return json({ error: 'INVALID_COMMERCE_ORDER_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'commerce.order.created',
        targetType: 'Order',
        targetId: input.orderId,
        before: {},
        after: {
          status: input.status,
          version: input.version,
          currency: input.currency,
          subtotalMinor: input.subtotalMinor,
          discountMinor: input.discountMinor,
          taxMinor: input.taxMinor,
          totalMinor: input.totalMinor,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/push-endpoint-mutation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: PushEndpointMutationAuditInput
      try { input = parsePushEndpointMutationAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_PUSH_ENDPOINT_AUDIT' }, 400) }
      if (request.headers.get('Idempotency-Key') !== input.idempotencyKey) return json({ error: 'IDEMPOTENCY_KEY_MISMATCH' }, 409)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'notification.push_endpoint.mutation_requested',
        targetType: 'NotificationPushEndpoint',
        targetId: input.installationId,
        before: {},
        after: {
          operation: input.operation,
          provider: 'expo',
          platform: input.platform,
          permissionStatus: input.permissionStatus,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/notification-preferences-update-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: NotificationPreferencesMutationAuditInput
      try { input = parseNotificationPreferencesMutationAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_NOTIFICATION_PREFERENCES_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'notification.preferences.update_requested',
        targetType: 'Notification',
        targetId: principal.userId,
        before: {},
        after: { preferences: input.preferences },
        occurredAt: new Date().toISOString(),
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/payment-method-revocation-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[2-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: PaymentMethodRevocationRequestAuditInput
      try { input = parsePaymentMethodRevocationRequestAuditInput(await readBoundedAuditJson(request, 1024)) }
      catch { return json({ error: 'INVALID_PAYMENT_METHOD_REVOCATION_AUDIT' }, 400) }
      if (request.headers.get('Idempotency-Key') !== input.idempotencyKey) return json({ error: 'IDEMPOTENCY_KEY_MISMATCH' }, 409)
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'payment_method.revocation_requested',
        targetType: 'PaymentMethod',
        targetId: input.savedPaymentMethodId,
        before: {},
        after: { operation: 'remove_saved_payment_method' },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-created') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      const declaredLength = Number(request.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > 4096) {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_AUDIT' }, 400)
      }
      let input: MembershipPlanAuditInput
      try {
        const bodyText = await request.text()
        if (new TextEncoder().encode(bodyText).byteLength > 4096) throw new Error('INVALID_MEMBERSHIP_PLAN_AUDIT')
        input = parseMembershipPlanAuditInput(JSON.parse(bodyText) as unknown)
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.created',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {},
        after: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: input.status,
          visibility: input.visibility,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }



    if (request.method === 'POST' && url.pathname === '/internal/audit-events/wallet-account-status') {
      let principal: ReturnType<typeof requireW07Transport>
      try {
        principal = requireW07Transport(request)
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }
      const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
      if (!/^L[1-8]$/.test(layer)) return json({ error: 'UNAUTHENTICATED' }, 401)

      let body: Record<string, unknown>
      try {
        const parsed = await readBoundedAuditJson(request, 4096)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_WALLET_STATUS_AUDIT')
        body = parsed as Record<string, unknown>
        const allowed = new Set(['eventId', 'accountId', 'expectedStatus', 'expectedVersion', 'nextStatus', 'reasonCode'])
        const statuses = ['ACTIVE', 'FROZEN', 'SUSPENDED', 'CLOSED']
        const transitions: Record<string, string[]> = {
          ACTIVE: ['FROZEN', 'SUSPENDED', 'CLOSED'],
          FROZEN: ['ACTIVE', 'SUSPENDED', 'CLOSED'],
          SUSPENDED: ['ACTIVE', 'CLOSED'],
          CLOSED: [],
        }
        if (Object.keys(body).length !== allowed.size || Object.keys(body).some((key) => !allowed.has(key)) ||
            typeof body.eventId !== 'string' || !/^evt_wallet_status_[a-f0-9]{64}$/.test(body.eventId) ||
            typeof body.accountId !== 'string' || !resourceIdPattern.test(body.accountId) ||
            typeof body.expectedStatus !== 'string' || !statuses.includes(body.expectedStatus) ||
            typeof body.nextStatus !== 'string' || !statuses.includes(body.nextStatus) ||
            body.expectedStatus === body.nextStatus || !transitions[body.expectedStatus].includes(body.nextStatus) ||
            !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1 || (body.expectedVersion as number) >= Number.MAX_SAFE_INTEGER ||
            typeof body.reasonCode !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(body.reasonCode)) {
          throw new Error('INVALID_WALLET_STATUS_AUDIT')
        }
      } catch {
        return json({ error: 'INVALID_WALLET_STATUS_AUDIT' }, 400)
      }

      const beforeWalletStatus = body.expectedStatus as string
      const afterWalletStatus = body.nextStatus as string
      const event: AuditEvent = {
        eventId: body.eventId as string,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: principal.userId === 'W07_SYSTEM' ? 'system' : 'user',
          layer: layer as AuditEvent['actor']['layer'],
        },
        action: 'wallet.account_status.changed',
        targetType: 'WalletAccount',
        targetId: body.accountId as string,
        before: {
          status: beforeWalletStatus,
          statusVersion: body.expectedVersion,
        },
        after: {
          status: afterWalletStatus,
          statusVersion: (body.expectedVersion as number) + 1,
        },
        reason: body.reasonCode as string,
        occurredAt: new Date().toISOString(),
      }
      return persistIdempotentWalletAccountStatusAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/coupon-operation') {
      let principal: { userId: string; layer: string; correlationId: string; requestId: string }
      try {
        if (request.headers.get('X-LuckRead-Caller') === 'W07') {
          const w07Principal = requireW07Transport(request)
          const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
          if (!/^L[2-8]$/.test(layer)) throw new ModerationRuntimeError('UNAUTHENTICATED', 401)
          principal = { ...w07Principal, layer }
        } else {
          principal = requireW01Transport(request)
        }
      } catch (error) {
        return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim())
      }

      const declaredLength = Number(request.headers.get('content-length') ?? '0')
      if (Number.isFinite(declaredLength) && declaredLength > 4096) {
        return json({ error: 'INVALID_COUPON_AUDIT' }, 400)
      }
      let input: CouponOperationAuditInput
      try {
        const bodyText = await request.text()
        if (new TextEncoder().encode(bodyText).byteLength > 4096) throw new Error('INVALID_COUPON_AUDIT')
        input = parseCouponOperationAuditInput(JSON.parse(bodyText) as unknown)
      } catch {
        return json({ error: 'INVALID_COUPON_AUDIT' }, 400)
      }

      const managementOperation = ['CREATED', 'REVISED', 'PUBLISHED', 'SUSPENDED', 'REVOKED'].includes(input.operation)
      if (
        (managementOperation && input.issuerType === 'PLATFORM' && !/^L[7-8]$/.test(principal.layer)) ||
        (managementOperation && input.issuerType === 'CREATOR' && !/^L[3-8]$/.test(principal.layer)) ||
        (!managementOperation && !/^L[2-8]$/.test(principal.layer))
      ) return json({ error: 'PERMISSION_DENIED' }, 403)

      const actionByOperation: Record<CouponOperationAuditInput['operation'], string> = {
        CREATED: 'coupon.definition.create_requested',
        REVISED: 'coupon.definition.revise_requested',
        PUBLISHED: 'coupon.definition.publish_requested',
        SUSPENDED: 'coupon.definition.suspend_requested',
        REVOKED: 'coupon.definition.revoke_requested',
        RESERVED: 'coupon.reservation.reserve_requested',
        ORDER_ATTACHED: 'coupon.reservation.order_attach_requested',
        REDEEMED: 'coupon.reservation.redeem_requested',
        RELEASED: 'coupon.reservation.release_requested',
        EXPIRED: 'coupon.reservation.expire_requested',
        REFUND_NO_RESTORE: 'coupon.reservation.refund_no_restore',
        DISPUTE_NO_RESTORE: 'coupon.reservation.dispute_no_restore',
      }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: principal.userId === 'W07_SYSTEM' ? 'system' : 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: actionByOperation[input.operation],
        targetType: input.targetType,
        targetId: input.targetId,
        before: {},
        after: {
          couponId: input.couponId,
          couponVersion: input.couponVersion,
          operation: input.operation,
          issuerType: input.issuerType,
          productType: input.productType,
          scopeRef: input.scopeRef,
          currency: input.currency,
          discountMethod: input.discountMethod,
          discountValue: input.discountValue,
          subtotalMinor: input.subtotalMinor,
          discountMinor: input.discountMinor,
          marketCode: input.marketCode,
          orderId: input.orderId,
        },
        occurredAt: input.occurredAt,
      }
      return persistIdempotentCouponOperationAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-publish-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }
      let input: MembershipPlanPublishRequestAuditInput
      try {
        input = parseMembershipPlanPublishRequestAuditInput(await readBoundedAuditJson(request, 2048))
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_PUBLISH_REQUEST_AUDIT' }, 400)
      }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.publish_requested',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
        },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          requestedStatus: input.requestedStatus,
          requestedVisibility: input.requestedVisibility,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }


    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-lifecycle-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanLifecycleRequestAuditInput
      try { input = parseMembershipPlanLifecycleRequestAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_LIFECYCLE_REQUEST_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId, requestId: principal.requestId, traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.lifecycle_requested', targetType: 'MembershipPlan', targetId: input.planId,
        before: { creatorId: input.creatorId, expectedVersion: input.expectedVersion },
        after: { creatorId: input.creatorId, expectedVersion: input.expectedVersion, action: input.action,
          requestedStatus: input.requestedStatus, requestedVisibility: input.requestedVisibility },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-update-requested') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanUpdateRequestAuditInput
      try { input = parseMembershipPlanUpdateRequestAuditInput(await readBoundedAuditJson(request, 4096)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_UPDATE_REQUEST_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.update_requested',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: { creatorId: input.creatorId, expectedVersion: input.expectedVersion },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          idempotencyKey: input.idempotencyKey,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
          benefits: input.benefits,
        },
        occurredAt: new Date().toISOString(),
      }
      return persistMembershipPlanMutationRequestAudit(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-lifecycle-changed') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanLifecycleAuditInput
      try { input = parseMembershipPlanLifecycleAuditInput(await readBoundedAuditJson(request, 2048)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_LIFECYCLE_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId, requestId: principal.requestId, traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: input.action === 'pause' ? 'membership.plan.paused' : input.action === 'resume' ? 'membership.plan.activated' : 'membership.plan.retired',
        targetType: 'MembershipPlan', targetId: input.planId,
        before: { creatorId: input.creatorId, planVersion: input.planVersion,
          status: input.action === 'pause' ? 'ACTIVE' : 'PAUSED',
          visibility: input.action === 'pause' ? 'PUBLIC' : 'PRIVATE', version: input.expectedVersion },
        after: { creatorId: input.creatorId, planVersion: input.planVersion,
          status: input.status, visibility: input.visibility, version: input.version },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-updated') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let input: MembershipPlanUpdateAuditInput
      try { input = parseMembershipPlanUpdateAuditInput(await readBoundedAuditJson(request, 6144)) }
      catch { return json({ error: 'INVALID_MEMBERSHIP_PLAN_UPDATE_AUDIT' }, 400) }
      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: { actorId: principal.userId, actorType: 'user', layer: principal.layer as AuditEvent['actor']['layer'] },
        action: 'membership.plan.updated',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          planVersion: input.planVersion - 1,
        },
        after: {
          creatorId: input.creatorId,
          expectedVersion: input.expectedVersion,
          planVersion: input.planVersion,
          version: input.version,
          status: input.status,
          visibility: input.visibility,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
          benefits: input.benefits,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/membership-plan-published') {
      let principal: ReturnType<typeof requireW01Transport>
      try { principal = requireW01Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (!/^L[3-8]$/.test(principal.layer)) {
        return json({ error: 'PERMISSION_DENIED' }, 403)
      }

      let input: MembershipPlanPublishAuditInput
      try {
        input = parseMembershipPlanPublishAuditInput(await readBoundedAuditJson(request, 4096))
      } catch {
        return json({ error: 'INVALID_MEMBERSHIP_PLAN_PUBLISH_AUDIT' }, 400)
      }

      const event: AuditEvent = {
        eventId: input.eventId,
        requestId: principal.requestId,
        traceId: principal.correlationId,
        actor: {
          actorId: principal.userId,
          actorType: 'user',
          layer: principal.layer as AuditEvent['actor']['layer'],
        },
        action: 'membership.plan.published',
        targetType: 'MembershipPlan',
        targetId: input.planId,
        before: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: 'DRAFT',
          visibility: 'PRIVATE',
          version: input.version - 1,
        },
        after: {
          creatorId: input.creatorId,
          planVersion: input.planVersion,
          status: input.status,
          visibility: input.visibility,
          version: input.version,
          name: input.name,
          tier: input.tier,
          billingInterval: input.billingInterval,
          priceMode: input.priceMode,
          priceMinor: input.priceMinor,
          minimumPriceMinor: input.minimumPriceMinor,
          suggestedPriceMinor: input.suggestedPriceMinor,
          maximumPriceMinor: input.maximumPriceMinor,
          offerKind: input.offerKind,
          foundingCapacity: input.foundingCapacity,
          currency: input.currency,
        },
        occurredAt: input.occurredAt,
      }
      return persistImmutableAuditEvent(env, event)
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/account-state-changed') {
      let input: AccountStateChangedAuditInput
      try { input = parseAccountStateChangedInput(await request.json()) }
      catch { return json({ error: 'INVALID_AUDIT_EVENT' }, 400) }
      try {
        const event = buildAccountStateChangedAuditEvent(input)
        await getW06AuditEventStore(env).append(event)
        return json({ eventId: event.eventId, action: event.action, targetType: event.targetType, targetId: event.targetId }, 201)
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('INVALID_AUDIT_EVENT:')) return json({ error: 'INVALID_AUDIT_EVENT' }, 400)
        return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/audit-events/admin-complimentary-grant-requested') {
      let transport: ReturnType<typeof requireW07Transport>
      try { transport = requireW07Transport(request) }
      catch (error) { return errorResponse(error, request.headers.get('X-LuckRead-Request-Id')?.trim()) }
      if (request.headers.has('Authorization') || request.headers.has('Cookie')) return json({ error: 'PERMISSION_DENIED' }, 403)
      const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
      if (!['L7', 'L8'].includes(layer)) return json({ error: 'PERMISSION_DENIED' }, 403)
      let value: unknown
      try { value = await readBoundedAuditJson(request, 4096) }
      catch { return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400) }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400)
      const input = value as Record<string, unknown>
      const allowed = new Set(['eventId', 'grantId', 'beneficiaryId', 'creatorId', 'sourceId', 'entitlementKey',
        'resourceScopeType', 'resourceScopeId', 'expiresAt', 'reason', 'idempotencyKey'])
      const textFields = ['eventId', 'grantId', 'beneficiaryId', 'creatorId', 'sourceId', 'entitlementKey',
        'resourceScopeId', 'expiresAt', 'reason', 'idempotencyKey']
      if (Object.keys(input).length !== allowed.size || Object.keys(input).some(key => !allowed.has(key)) ||
          textFields.some(key => typeof input[key] !== 'string' || !(input[key] as string).trim() || (input[key] as string).length > 1024) ||
          input.resourceScopeType !== 'CREATOR' || input.resourceScopeId !== input.creatorId ||
          !Number.isFinite(Date.parse(input.expiresAt as string)) ||
          request.headers.get('Idempotency-Key') !== input.idempotencyKey) {
        return json({ error: 'INVALID_ADMIN_COMPLIMENTARY_GRANT_AUDIT' }, 400)
      }
      const event: AuditEvent = {
        eventId: input.eventId as string,
        requestId: transport.requestId,
        traceId: transport.correlationId,
        actor: { actorId: transport.userId, actorType: 'admin', layer: layer as 'L7' | 'L8' },
        action: 'membership.entitlement.admin_complimentary.requested',
        targetType: 'EntitlementGrant',
        targetId: input.grantId as string,
        reason: input.reason as string,
        before: {},
        after: {
          beneficiaryId: input.beneficiaryId,
          creatorId: input.creatorId,
          sourceId: input.sourceId,
          entitlementKey: input.entitlementKey,
          resourceScopeType: input.resourceScopeType,
          resourceScopeId: input.resourceScopeId,
          expiresAt: input.expiresAt,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        },
        occurredAt: new Date().toISOString(),
      }
      let store: AuditEventStore
      let existing: AuditEvent | null
      try {
        store = getW06AuditEventStore(env)
        existing = await store.findByEventId(event.eventId)
      } catch {
        return json({ error: 'AUDIT_EVENT_LOOKUP_FAILED' }, 503)
      }
      if (existing) {
        if (!matchesMembershipPlanMutationRequestAudit(existing, event)) return json({ error: 'AUDIT_EVENT_CONFLICT' }, 409)
        return json({ eventId: event.eventId, occurredAt: existing.occurredAt, correlationId: existing.traceId, replayed: true }, 200)
      }
      try {
        await store.append(event)
        return json({ eventId: event.eventId, occurredAt: event.occurredAt, correlationId: event.traceId, replayed: false }, 201)
      } catch {
        try {
          const raced = await store.findByEventId(event.eventId)
          if (raced && matchesMembershipPlanMutationRequestAudit(raced, event)) {
            return json({ eventId: event.eventId, occurredAt: raced.occurredAt, correlationId: raced.traceId, replayed: true }, 200)
          }
        } catch {
          // An uncertain audit result must keep the Grant mutation closed.
        }
        return json({ error: 'AUDIT_EVENT_PERSISTENCE_FAILED' }, 503)
      }
    }

    return new Response(null, { status: 404 })
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      await drainModerationOutbox(getW06ModerationDecisionWriteStore(env), env.W03_CONTENT_MODERATION, 10)
    } catch {
      // The next scheduled run retries durable outbox records.
    }
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    await processQueueBatch(batch, async (raw) => {
      try {
        parseEventEnvelopeMetadata(raw)
        const body = raw && typeof raw === 'object'
          ? raw as Record<string, unknown>
          : null
        const auditEventStore = getW06AuditEventStore(env)
        if (body?.eventType === 'user.session.revoked') {
          await consumeSessionRevokedAuditEvent(auditEventStore, raw)
        } else if (typeof body?.eventType === 'string' && body.eventType.startsWith('auth.mfa.')) {
          await consumeMfaAuditEvent(auditEventStore, raw)
        } else {
          await consumeAccountStateChanged(auditEventStore, raw)
        }
      } catch (error) {
        if (error instanceof Error &&
            (error.message === 'INVALID_AUTH_013_EVENT' || error.message === 'INVALID_AUTH_007_MFA_EVENT' || error.message === 'INVALID_AUTH_010_SESSION_EVENT')) {
          throw new QueueTaskFailure('Invalid W06 audit queue event', 'poison', error.message)
        }
        if (error instanceof Error &&
            (error.message === 'MFA_AUDIT_EVENT_IDENTITY_CONFLICT' || error.message === 'SESSION_AUDIT_EVENT_IDENTITY_CONFLICT')) {
          throw new QueueTaskFailure('Conflicting W06 audit event identity', 'permanent', error.message)
        }
        // Unknown/storage failures remain transient; event consumers own validation and idempotency.
        throw error
      }
    })
  },
}
