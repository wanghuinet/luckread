import { resolveCookieContentPrincipal, W03ContentClientError } from '../../../../../content/w03-content-client.js'
import { callW07Subscription, W07SubscriptionClientError } from '../../../../../subscription/w07-subscription-client.js'

type RouteContext = { params: Promise<{ offerId: string }> }
const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status, headers: { 'cache-control': 'no-store' } })

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const principal = await resolveCookieContentPrincipal(request)
    if (principal instanceof Response) return principal
    const { offerId } = await context.params
    if (!/^aof_[a-f0-9]{64}$/.test(offerId)) return errorResponse(404, 'RESOURCE_NOT_FOUND', 'Article offer not found')
    const response = await callW07Subscription({
      request, pathname: `/commerce/article-offers/${encodeURIComponent(offerId)}`,
      method: 'GET', principal,
    })
    if (!response.ok) return response
    const envelope: unknown = await response.clone().json().catch((): null => null)
    const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
      ? (envelope as { data?: Record<string, unknown> }).data : undefined
    const offer = data?.offer && typeof data.offer === 'object' && !Array.isArray(data.offer)
      ? data.offer as Record<string, unknown> : undefined
    if (!data || data.offerId !== offerId || data.status !== 'ACTIVE' ||
        typeof data.contentId !== 'string' || !data.contentId.trim() ||
        typeof data.creatorId !== 'string' || !data.creatorId.trim() ||
        !Number.isSafeInteger(data.currentVersion) || Number(data.currentVersion) < 1 ||
        !Number.isSafeInteger(data.version) || Number(data.version) < 1 ||
        !offer || offer.version !== data.currentVersion ||
        !Number.isSafeInteger(offer.priceMinor) || Number(offer.priceMinor) < 1 ||
        typeof offer.currency !== 'string' || !/^[A-Z]{3}$/.test(offer.currency) ||
        !Array.isArray(offer.territoryCodes) || offer.territoryCodes.length < 1 ||
        !offer.territoryCodes.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(code)))) {
      return errorResponse(503, 'ARTICLE_OFFER_RESPONSE_INVALID', 'Active article offer could not be verified')
    }
    return response
  } catch (error) {
    if (error instanceof W07SubscriptionClientError) return errorResponse(error.status, error.code, error.message)
    if (error instanceof W03ContentClientError) return errorResponse(error.status, error.code, 'Article offer access unavailable')
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Article offer service unavailable')
  }
}


export const dynamic = 'force-dynamic'
