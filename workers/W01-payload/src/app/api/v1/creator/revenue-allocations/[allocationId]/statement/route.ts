import { resolveCookieContentPrincipal, resolveVerifiedContentCreatorId } from '../../../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../../../subscription/w07-subscription-client.js'
import { authorizeCreatorAllocationStatementReadPermission } from '../../../../../../../commerce/w07-commerce-client.js'
import { W08CreatorClientError } from '../../../../../../../auth/w08-creator-client.js'

const errorResponse = (status: number, code: string, message: string) => Response.json(
  { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
  { status, headers: { 'cache-control': 'no-store' } },
)

type RouteContext = { params: Promise<{ allocationId: string }> }

/** Creator-only, owner-scoped PAY-007 allocation statement read through W01 -> W07. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    const { allocationId } = await context.params
    if (typeof allocationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(allocationId)) {
      return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Creator allocation statement not found')
    }
    const creatorId = await resolveVerifiedContentCreatorId(request, principal)
    if (creatorId instanceof Response) return creatorId
    const denied = await authorizeCreatorAllocationStatementReadPermission(request, principal, allocationId, creatorId)
    if (denied) return denied
    return await callW07Subscription({
      request,
      pathname: '/internal/creator-revenue-allocations/' + encodeURIComponent(allocationId) + '/statement',
      method: 'GET',
      principal,
      verifiedCreatorId: creatorId,
    })
  } catch (error) {
    if (error instanceof W08CreatorClientError) return errorResponse(503, 'AUTHORIZATION_UNAVAILABLE', 'Creator revenue authorization unavailable')
    if (error instanceof W07SubscriptionClientError) {
      return errorResponse(error.status, error.code, error.message)
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Creator allocation statement unavailable')
  }
}
