import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { ContentPrincipal } from '../content/w03-content-client.js'

type W06ModerationService = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

export class W06ModerationClientError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export type W06ModerationPermissionContext = Readonly<{
  decision: 'ALLOW'
  permission: 'moderation.queue.read' | 'moderation.case.read' | 'moderation.decide' | 'merchant.market.review' | 'jurisdiction.policy.review' | 'provider.capability.review' | 'rights_commercial_license.submit' | 'rights_commercial_license.review'
  resourceType: 'ModerationQueue' | 'ModerationCase' | 'MerchantMarketReview' | 'JurisdictionPolicyReview' | 'ProviderCapabilityReview' | 'RightsCommercialLicenseRequest'
  reviewerScope?: 'platform' | 'own'
  policyVersion: 'casl-l0-l8-v1'
  subjectId: string
  layer: string
}>

async function getW06Service(): Promise<W06ModerationService> {
  const context = await getCloudflareContext({ async: true })
  const service = (context.env as unknown as { W06_MODERATION?: W06ModerationService }).W06_MODERATION
  if (!service) throw new W06ModerationClientError(503, 'SERVICE_UNAVAILABLE', 'Moderation service unavailable')
  return service
}

const requestId = (request: Request): string => {
  const value = request.headers.get('X-LuckRead-Request-Id')?.trim()
  return value && /^req_[A-Za-z0-9_-]{1,123}$/.test(value)
    ? value
    : `req_${crypto.randomUUID().replaceAll('-', '')}`
}

/** Dedicated fixed route for the durable membership-plan audit record. */
export async function callW06MembershipPlanAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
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
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/membership-plan-created',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}



/** Durable W06 audit receipt for a coupon definition or reservation lifecycle operation. */
export async function callW06CouponOperationAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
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
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/coupon-operation',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Durable intent record written before a membership plan becomes public. */
export async function callW06MembershipPlanPublishRequestAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    planId: string
    creatorId: string
    expectedVersion: number
    requestedStatus: 'ACTIVE'
    requestedVisibility: 'PUBLIC'
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/membership-plan-publish-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Dedicated durable audit path for publishing an owned membership plan. */
export async function callW06MembershipPlanPublishAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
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
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/membership-plan-published',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}


/** Durable intent event written before membership plan commercial terms change. */
export async function callW06MembershipPlanUpdateRequestAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string; planId: string; creatorId: string; expectedVersion: number; idempotencyKey: string
    name: string; tier: string; billingInterval: 'MONTHLY' | 'YEARLY'
    priceMode: 'FIXED' | 'FLEXIBLE'; priceMinor: number | null
    minimumPriceMinor: number | null; suggestedPriceMinor: number | null; maximumPriceMinor: number | null
    offerKind: 'STANDARD' | 'FOUNDING'
    foundingCapacity: number | null
    currency: string; benefits: string[]
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/membership-plan-update-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Immutable audit of a newly selected commercial plan version. */
export async function callW06MembershipPlanUpdateAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string; planId: string; creatorId: string; expectedVersion: number
    planVersion: number; status: 'DRAFT' | 'ACTIVE' | 'PAUSED'; visibility: 'PRIVATE' | 'PUBLIC'
    version: number; occurredAt: string; name: string; tier: string
    billingInterval: 'MONTHLY' | 'YEARLY'; priceMode: 'FIXED' | 'FLEXIBLE'; priceMinor: number | null
    minimumPriceMinor: number | null; suggestedPriceMinor: number | null; maximumPriceMinor: number | null
    offerKind: 'STANDARD' | 'FOUNDING'
    foundingCapacity: number | null
    currency: string; benefits: string[]
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/membership-plan-updated',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Durable intent record written before changing a plan's sale-availability state. */
export async function callW06MembershipPlanLifecycleRequestAudit(input: {
  request: Request; principal: ContentPrincipal
  body: { eventId: string; planId: string; creatorId: string; expectedVersion: number; action: 'pause' | 'resume' | 'retire'; requestedStatus: 'PAUSED' | 'ACTIVE' | 'RETIRED'; requestedVisibility: 'PRIVATE' | 'PUBLIC' }
}): Promise<Response> {
  return callW06Moderation({ request: input.request, pathname: '/internal/audit-events/membership-plan-lifecycle-requested', method: 'POST', principal: input.principal, body: input.body })
}

/** Immutable audit for pausing/resuming sales or retiring a paused membership plan. */
export async function callW06MembershipPlanLifecycleAudit(input: {
  request: Request; principal: ContentPrincipal
  body: { eventId: string; planId: string; creatorId: string; expectedVersion: number; planVersion: number; action: 'pause' | 'resume' | 'retire'; status: 'PAUSED' | 'ACTIVE' | 'RETIRED'; visibility: 'PRIVATE' | 'PUBLIC'; version: number; occurredAt: string }
}): Promise<Response> {
  return callW06Moderation({ request: input.request, pathname: '/internal/audit-events/membership-plan-lifecycle-changed', method: 'POST', principal: input.principal, body: input.body })
}

/** Durable audit of an authenticated subscriber's requested paid plan upgrade. */
export async function callW06SubscriptionPlanChangeRequestAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    attemptId: string
    subscriberId: string
    subscriptionId: string
    targetPlanId: string
    changeType: 'UPGRADE' | 'DOWNGRADE_SCHEDULE' | 'BILLING_INTERVAL_CHANGE_SCHEDULE'
    expectedEtag: string
    requestedAt: string
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/subscription-plan-change-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Durable request-intent audit for W01-orchestrated Group Workspace mutations. */
export async function callW06GroupWorkspaceOperationRequestAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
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
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/group-workspace-operation-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Dedicated durable audit path for a validated, newly created W07 Order DTO. */
export async function callW06CommerceOrderAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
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
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/commerce-order-created',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

export async function callW06PaymentMethodRevocationRequestAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    savedPaymentMethodId: string
    idempotencyKey: string
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/payment-method-revocation-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Durable, token-free intent audit for authenticated Expo push endpoint mutations. */
export async function callW06PushEndpointMutationAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    installationId: string
    operation: 'REGISTER' | 'REMOVE'
    idempotencyKey: string
    platform: 'ios' | 'android' | null
    permissionStatus: 'granted' | 'denied' | 'undetermined' | null
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/push-endpoint-mutation-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

/** Durable audit for an authenticated user's notification preference change. */
export async function callW06NotificationPreferencesMutationAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    preferences: Partial<{ follow: boolean; like: boolean; comment: boolean; mention: boolean }>
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/notification-preferences-update-requested',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

export /** Durable W06 audit for DeveloperApp creation and version-fenced metadata update intent. */
export async function callW06DeveloperAppAudit(input: {
  request: Request
  principal: ContentPrincipal
  body: {
    eventId: string
    operation: 'CREATED' | 'UPDATE_REQUESTED'
    appId: string
    organizationId: string
    appType: 'MINI_APP' | 'GAME'
    slug: string
    displayName: string
    status: 'DRAFT'
    version: number
    occurredAt?: string
    expectedVersion?: number
    idempotencyKey?: string
  }
}): Promise<Response> {
  return callW06Moderation({
    request: input.request,
    pathname: '/internal/audit-events/developer-app-operation',
    method: 'POST',
    principal: input.principal,
    body: input.body,
  })
}

async function callW06Moderation(input: {
  request: Request
  pathname: string
  method: string
  principal: ContentPrincipal
  body?: unknown
  permissionContext?: W06ModerationPermissionContext
}): Promise<Response> {
  if (!input.principal.userId || !input.principal.layer) {
    return Response.json(
      { error: { code: 'UNAUTHENTICATED', message: 'Authentication required', details: {} }, requestId: `req_${crypto.randomUUID()}` },
      { status: 401, headers: { 'cache-control': 'no-store' } },
    )
  }

  const service = await getW06Service()
  const headers = new Headers({
    'X-LuckRead-Caller': 'W01',
    'X-LuckRead-Transport-Version': '1.0',
    'X-LuckRead-Principal-User-Id': input.principal.userId,
    'X-LuckRead-Principal-Layer': input.principal.layer,
    'X-LuckRead-Correlation-Id':
      input.request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID(),
    'X-LuckRead-Request-Id': requestId(input.request),
  })
  if (input.permissionContext) {
    headers.set('X-LuckRead-Authz-Decision', input.permissionContext.decision)
    headers.set('X-LuckRead-Authz-Permission', input.permissionContext.permission)
    headers.set('X-LuckRead-Authz-Resource-Type', input.permissionContext.resourceType)
    headers.set('X-LuckRead-Authz-Policy-Version', input.permissionContext.policyVersion)
    headers.set('X-LuckRead-Authz-Subject-Id', input.permissionContext.subjectId)
    headers.set('X-LuckRead-Authz-Layer', input.permissionContext.layer)
    if (input.permissionContext.reviewerScope) headers.set('X-LuckRead-Authz-Resource-Scope', input.permissionContext.reviewerScope)
  }

  const ifMatch = input.request.headers.get('If-Match')
  const idempotencyKey = input.request.headers.get('Idempotency-Key')
  if (ifMatch) headers.set('If-Match', ifMatch)
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey)

  let body: BodyInit | undefined
  if (input.body !== undefined) {
    headers.set('content-type', 'application/json; charset=utf-8')
    body = JSON.stringify(input.body)
  }

  const response = await service.fetch(
    new Request(`https://luckread-w06.internal${input.pathname}`, {
      method: input.method,
      headers,
      body,
    }),
  )

  return new Response(await response.arrayBuffer(), {
    status: response.status,
    headers: {
      'content-type': response.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}
