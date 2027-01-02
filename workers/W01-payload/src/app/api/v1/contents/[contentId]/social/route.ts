import { resolveSocialWritePrincipal, socialWriteRateLimitResponse } from '@/social/social-write-guard'
import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { cachedPublicGet } from '../../../../../../lib/public-response-cache.js'
import { hasAuthenticatedSessionCredential } from '../../../../../../lib/content-list-cache-guard.js'
import { TrafficLimitError, enforcePublicReadRateLimit, rateLimitResponse } from '../../../../../../auth/traffic-limit.js'
import {
  callW05Social,
  callW05SocialPublic,
  resolveCookieSocialPrincipal,
  resolveOptionalCookieSocialPrincipal,
  resolveSocialMentionTargets,
  W05SocialClientError,
} from '../../../../../../social/w05-social-client.js'
import { callW03Content } from '../../../../../../content/w03-content-client.js'
import { readTrustedArticleBodyForSocialTokens } from '../../../../../../lib/article-summary-preview.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, details: {} }, requestId: crypto.randomUUID() }, { status })

export async function GET(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const { contentId } = await context.params
    if (!contentId.trim()) return errorResponse(400, 'VALIDATION_FAILED', 'Invalid content id')
    const viewer = await resolveOptionalCookieSocialPrincipal(request)
    if (viewer instanceof Response) return viewer
    if (!viewer && !hasAuthenticatedSessionCredential(request)) {
      await enforcePublicReadRateLimit(request)
      return await cachedPublicGet(
        request,
        'content-social',
        () => callW05SocialPublic({
          request,
          pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/summary',
          method: 'GET',
        }),
        10,
      )
    }
    return await callW05SocialPublic({
      request,
      pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/summary',
      method: 'GET',
      principal: viewer,
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const { contentId } = await context.params
    if (!contentId.trim()) return errorResponse(400, 'VALIDATION_FAILED', 'Invalid content id')
    const principal = await resolveSocialWritePrincipal(request, 'content-social-metadata')
    if (principal instanceof Response) return principal

    const parsed = await readBoundedJsonBody(request, 48 * 1024)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid social metadata request')
    const value: unknown = parsed.value
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Invalid social metadata request')
    }

    let text = (value as { text?: unknown }).text
    if (text === undefined) {
      const contentResponse = await callW03Content({
        request,
        pathname: '/internal/content/contents/' + encodeURIComponent(contentId),
        method: 'GET',
        principal,
      })
      if (!contentResponse.ok) return contentResponse
      let contentData: unknown
      try { contentData = await contentResponse.json() } catch { return errorResponse(503, 'INVALID_CONTENT_RESPONSE', 'Content response could not be read') }
      const record = contentData as { bodyRef?: unknown }
      if (typeof record.bodyRef !== 'string' || !record.bodyRef.trim()) {
        return errorResponse(409, 'CONTENT_BODY_UNAVAILABLE', 'Content body is unavailable')
      }

      const storedBody = await readTrustedArticleBodyForSocialTokens(record.bodyRef, new URL(request.url).origin)
      if (storedBody === null) {
        return errorResponse(409, 'CONTENT_BODY_UNAVAILABLE', 'Content body is unavailable')
      }
      text = storedBody
    }
    if (typeof text !== 'string' || text.length > 10000) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Invalid social metadata text')
    }

    const mentions = await resolveSocialMentionTargets(text)
    return await callW05Social({
      request,
      pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/tokens',
      method: 'POST',
      principal,
      body: { text, mentions },
    })
  } catch (error) {
    const limited = socialWriteRateLimitResponse(error, request)
    if (limited) return limited
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
