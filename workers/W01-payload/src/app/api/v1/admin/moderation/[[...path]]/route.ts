import {
  callW06Moderation,
  W06ModerationClientError,
} from '../../../../../../moderation/w06-moderation-client.js'
import {
  callW08Creator,
  creatorServiceUnavailable,
} from '../../../../../../auth/w08-creator-client.js'
import { resolveCookieContentPrincipal } from '../../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../../subscription/w07-subscription-client.js'

const jsonError = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } },
  )

type BoundedBodyResult = { ok: true; value: unknown } | { ok: false; response: Response }

async function readBoundedJson(request: Request, maxBytes: number): Promise<BoundedBodyResult> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', 'Request body is too large') }
  }
  if (!request.body) return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', 'A JSON body is required') }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let byteLength = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      byteLength += part.value.byteLength
      if (byteLength > maxBytes) {
        await reader.cancel()
        return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', 'Request body is too large') }
      }
      chunks.push(part.value)
    }
  } catch {
    return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', 'A valid JSON body is required') }
  }
  const bytes = new Uint8Array(byteLength)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  } catch {
    return { ok: false, response: jsonError(400, 'VALIDATION_FAILED', 'A valid JSON body is required') }
  }
}

type RequiredModerationPermission = Readonly<{
  permission: 'moderation.queue.read' | 'moderation.case.read' | 'moderation.decide' | 'merchant.market.review' | 'jurisdiction.policy.review' | 'provider.capability.review' | 'jurisdiction.policy.manage' | 'rights_commercial_license.review'
  resourceType: 'ModerationQueue' | 'ModerationCase' | 'MerchantMarketReview' | 'JurisdictionPolicyReview' | 'ProviderCapabilityReview' | 'JurisdictionPolicy' | 'RightsCommercialLicenseRequest'
  reviewerScope?: 'platform'
}>

const resolvePath = (segments: string[] | undefined): {
  pathname: string
  needsBody: boolean
  permission: RequiredModerationPermission
  service?: 'W07'
} | null => {
  const parts = (segments ?? []).map((segment) => decodeURIComponent(segment))
  if (parts.length === 1 && parts[0] === 'queue') {
    return {
      pathname: '/admin/moderation/queue',
      needsBody: false,
      permission: { permission: 'moderation.queue.read', resourceType: 'ModerationQueue' },
    }
  }
  if (parts.length === 2 && parts[0] === 'cases') {
    return {
      pathname: `/admin/moderation/cases/${encodeURIComponent(parts[1])}`,
      needsBody: false,
      permission: { permission: 'moderation.case.read', resourceType: 'ModerationCase' },
    }
  }
  if (parts.length === 3 && parts[0] === 'cases' && parts[2] === 'decision') {
    return {
      pathname: `/admin/moderation/cases/${encodeURIComponent(parts[1])}/decision`,
      needsBody: true,
      permission: { permission: 'moderation.decide', resourceType: 'ModerationCase' },
    }
  }
  if (parts.length === 3 && parts[0] === 'jurisdiction-policy' &&
      parts[1] === 'approvals' && parts[2] === 'consume') {
    return {
      pathname: '/internal/jurisdiction-policy/review-approvals/consume',
      needsBody: true,
      permission: { permission: 'jurisdiction.policy.manage', resourceType: 'JurisdictionPolicy' },
      service: 'W07',
    }
  }
  if (parts.length === 2 && parts[0] === 'jurisdiction-policy' && parts[1] === 'drafts') {
    return {
      pathname: '/internal/jurisdiction-policy/drafts',
      needsBody: true,
      permission: { permission: 'jurisdiction.policy.manage', resourceType: 'JurisdictionPolicy' },
      service: 'W07',
    }
  }
  if (parts.length === 2 && parts[0] === 'jurisdiction-policy' && parts[1] === 'reviews') {
    return {
      pathname: '/admin/jurisdiction-policy/reviews',
      needsBody: false,
      permission: { permission: 'jurisdiction.policy.review', resourceType: 'JurisdictionPolicyReview', reviewerScope: 'platform' },
    }
  }
  if (parts.length === 4 && parts[0] === 'jurisdiction-policy' && parts[1] === 'reviews' && parts[3] === 'decision') {
    return {
      pathname: `/admin/jurisdiction-policy/reviews/${encodeURIComponent(parts[2])}/decision`,
      needsBody: true,
      permission: { permission: 'jurisdiction.policy.review', resourceType: 'JurisdictionPolicyReview', reviewerScope: 'platform' },
    }
  }
  if (parts.length === 3 && parts[0] === 'provider-capability' && parts[1] === 'reviews' && parts[2] === 'submit') {
    return { pathname:'/internal/provider-capability/reviews/submit',needsBody:true,
      permission:{permission:'provider.capability.review',resourceType:'ProviderCapabilityReview',reviewerScope:'platform'},service:'W07' }
  }
  if (parts.length === 2 && parts[0] === 'provider-capability' && parts[1] === 'reviews') {
    return { pathname: '/admin/provider-capability/reviews', needsBody: false,
      permission: { permission: 'provider.capability.review', resourceType: 'ProviderCapabilityReview', reviewerScope: 'platform' } }
  }
  if (parts.length === 4 && parts[0] === 'provider-capability' && parts[1] === 'reviews' && parts[3] === 'decision') {
    return { pathname: `/admin/provider-capability/reviews/${encodeURIComponent(parts[2])}/decision`, needsBody: true,
      permission: { permission: 'provider.capability.review', resourceType: 'ProviderCapabilityReview', reviewerScope: 'platform' } }
  }
  if (parts.length === 2 && parts[0] === 'rights-commercial-licenses' && parts[1] === 'reviews') {
    return {
      pathname: '/admin/rights-commercial-licenses',
      needsBody: false,
      permission: { permission: 'rights_commercial_license.review', resourceType: 'RightsCommercialLicenseRequest', reviewerScope: 'platform' },
    }
  }
  if (parts.length === 4 && parts[0] === 'rights-commercial-licenses' && parts[1] === 'reviews' && parts[3] === 'decision') {
    return {
      pathname: `/admin/rights-commercial-licenses/${encodeURIComponent(parts[2])}/decision`,
      needsBody: true,
      permission: { permission: 'rights_commercial_license.review', resourceType: 'RightsCommercialLicenseRequest', reviewerScope: 'platform' },
    }
  }
  if (parts.length === 2 && parts[0] === 'merchant-market' && parts[1] === 'reviews') {
    return {
      pathname: '/admin/merchant-market/reviews',
      needsBody: false,
      permission: { permission: 'merchant.market.review', resourceType: 'MerchantMarketReview', reviewerScope: 'platform' },
    }
  }
  if (parts.length === 4 && parts[0] === 'merchant-market' && parts[1] === 'reviews' && parts[3] === 'decision') {
    return {
      pathname: `/admin/merchant-market/reviews/${encodeURIComponent(parts[2])}/decision`,
      needsBody: true,
      permission: { permission: 'merchant.market.review', resourceType: 'MerchantMarketReview', reviewerScope: 'platform' },
    }
  }
  return null
}

type VerifiedModerationPermission = Readonly<{
  decision: 'ALLOW'
  permission: RequiredModerationPermission['permission']
  resourceType: RequiredModerationPermission['resourceType']
  policyVersion: 'casl-l0-l8-v1'
  subjectId: string
  layer: string
  reviewerScope?: 'platform'
}>

async function authorizeModerationRequest(
  request: Request,
  principal: { userId: string; layer: string },
  required: RequiredModerationPermission,
): Promise<VerifiedModerationPermission | Response> {
  let response: Response
  try {
    const authorizationRequest = new Request(request.url, {
      method: 'POST',
      headers: new Headers(request.headers),
      body: JSON.stringify({
        action: required.permission,
        resourceType: required.resourceType,
      }),
    })
    response = await callW08Creator(
      authorizationRequest,
      '/internal/authz/check-permission',
      'POST',
    )
  } catch (error) {
    return creatorServiceUnavailable(error)
  }

  if (!response.ok) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }

  const value: unknown = await response.json().catch((): null => null)
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }
  const result = value as Record<string, unknown>
  if (result.decision === 'DENY') {
    return jsonError(403, 'PERMISSION_DENIED', 'Permission denied')
  }
  if (
    result.decision !== 'ALLOW' ||
    result.action !== required.permission ||
    result.resourceType !== required.resourceType ||
    result.policyVersion !== 'casl-l0-l8-v1' ||
    result.layer !== principal.layer ||
    (['merchant.market.review', 'jurisdiction.policy.review', 'provider.capability.review', 'jurisdiction.policy.manage', 'rights_commercial_license.review'].includes(required.permission) && !['L7','L8'].includes(principal.layer))
  ) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }

  return {
    decision: 'ALLOW',
    permission: required.permission,
    resourceType: required.resourceType,
    policyVersion: 'casl-l0-l8-v1',
    subjectId: principal.userId,
    layer: principal.layer,
    ...(required.reviewerScope ? { reviewerScope: required.reviewerScope } : {}),
  }
}

const run = async (request: Request, context: { params: Promise<{ path?: string[] }> }) => {
  const resolved = resolvePath((await context.params).path)
  if (!resolved) return jsonError(404, 'NOT_FOUND', 'Moderation route not found')

  const principal = await resolveCookieContentPrincipal(request)
  if (principal instanceof Response) return principal
  if (!principal.userId || !principal.layer) {
    return jsonError(401, 'UNAUTHENTICATED', 'Authentication required')
  }

  const permissionContext = await authorizeModerationRequest(request, principal, resolved.permission)
  if (permissionContext instanceof Response) return permissionContext

  let body: unknown = undefined
  if (resolved.needsBody) {
    if (resolved.service === 'W07') {
      const parsed = await readBoundedJson(request, 16_384)
      if (parsed.ok === false) return parsed.response
      body = parsed.value
    } else {
      try {
        body = await request.json()
      } catch {
        return jsonError(422, 'VALIDATION_FAILED', 'Invalid moderation request')
      }
    }
  }

  if (resolved.service === 'W07') {
    try {
      return await callW07Subscription({
        request,
        pathname: resolved.pathname,
        method: request.method,
        principal,
        body,
      })
    } catch (error) {
      if (error instanceof W07SubscriptionClientError) {
        return jsonError(error.status, error.code, 'Jurisdiction policy service unavailable')
      }
      return jsonError(503, 'SERVICE_UNAVAILABLE', 'Jurisdiction policy service unavailable')
    }
  }

  try {
    return await callW06Moderation({
      request,
      pathname: resolved.pathname,
      method: request.method,
      principal,
      body,
      permissionContext: permissionContext as Parameters<typeof callW06Moderation>[0]['permissionContext'],
    })
  } catch (error) {
    if (error instanceof W06ModerationClientError) {
      return jsonError(error.status, error.code, error.message)
    }
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Moderation service unavailable')
  }
}

export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  const parts = (await context.params).path ?? []
  if (parts.length === 3 && parts[0] === 'provider-capability' && parts[1] === 'reviews' && parts[2] === 'submit') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
  }
  if (parts.length === 2 && parts[0] === 'jurisdiction-policy' && parts[1] === 'drafts') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
  }

  if (parts.length === 3 && parts[0] === 'jurisdiction-policy' &&
      parts[1] === 'approvals' && parts[2] === 'consume') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
  }
  return run(request, context)
}

export async function POST(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  const parts = (await context.params).path ?? []
  if (!(parts.length === 2 && parts[0] === 'jurisdiction-policy' && parts[1] === 'drafts') &&
      !(parts.length === 3 && parts[0] === 'provider-capability' && parts[1] === 'reviews' && parts[2] === 'submit') &&
      !(parts.length === 3 && parts[0] === 'jurisdiction-policy' && parts[1] === 'approvals' && parts[2] === 'consume') &&
      !((parts.length === 3 && parts[2] === 'decision') || (parts.length === 4 && (parts[0] === 'merchant-market' || parts[0] === 'jurisdiction-policy' || parts[0] === 'provider-capability' || parts[0] === 'rights-commercial-licenses') && parts[1] === 'reviews' && parts[3] === 'decision'))) {
    return jsonError(404, 'NOT_FOUND', 'Moderation route not found')
  }
  return run(request, { params: Promise.resolve({ path: parts }) })
}

export const dynamic = 'force-dynamic'
