import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { resolveSocialWritePrincipal, socialWriteRateLimitResponse } from '@/social/social-write-guard'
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
import { invalidatePublicContentComments } from '../../../../../../lib/public-response-cache.js'
import { enrichCommentListAuthors } from '../../../../../../lib/enrich-public-authors.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status: code === 'VALIDATION_FAILED' && status === 400 ? 422 : status, headers: { 'cache-control': 'no-store' } },
  )

const resolveContentId = async (
  context: { params: Promise<{ contentId: string }> },
): Promise<string> => {
  const { contentId } = await context.params
  if (!contentId.trim()) throw new W05SocialClientError(400, 'VALIDATION_FAILED', 'Invalid content id')
  return contentId
}

export async function GET(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const contentId = await resolveContentId(context)
    const url = new URL(request.url)
    const query = new URLSearchParams()
    const cursor = url.searchParams.get('cursor')
    const limit = url.searchParams.get('limit')
    const sortValues = url.searchParams.getAll('sort')
    if (sortValues.length > 1) throw new W05SocialClientError(400, 'VALIDATION_FAILED', 'Invalid comment sort')
    const sort = sortValues[0]
    if (cursor) query.set('cursor', cursor)
    if (limit) query.set('limit', limit)
    if (sort) query.set('sort', sort)
    const suffix = query.toString() ? '?' + query.toString() : ''

    const viewer = await resolveOptionalCookieSocialPrincipal(request)
    if (viewer instanceof Response) return viewer

    if (!viewer && !hasAuthenticatedSessionCredential(request)) {
      await enforcePublicReadRateLimit(request)
      return await cachedPublicGet(
        request,
        'content-comments',
        async () => enrichCommentListAuthors(await callW05SocialPublic({
          request,
          pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/comments' + suffix,
          method: 'GET',
        })),
        10,
      )
    }

    const response = await callW05SocialPublic({
      request,
      pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/comments' + suffix,
      method: 'GET',
      principal: viewer,
    })
    return await enrichCommentListAuthors(response)
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) {
      return errorResponse(error.status, error.code, error.message)
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ contentId: string }> },
): Promise<Response> {
  try {
    const principal = await resolveSocialWritePrincipal(request, 'contentCommentCreate')
    if (principal instanceof Response) return principal

    const contentId = await resolveContentId(context)
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key required')
    if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')

    const parsed = await readBoundedJsonBody(request, 65536)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid comment request')
    const value: unknown = parsed.value

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid comment request')
    }

    const body = (value as { body?: unknown }).body
    const parentId = (value as { parentId?: unknown }).parentId
    if (
      typeof body !== 'string' ||
      (parentId !== undefined && parentId !== null && typeof parentId !== 'string')
    ) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid comment request')
    }

    const mentions = await resolveSocialMentionTargets(body)
    const response = await callW05Social({
      request,
      pathname: '/internal/social/contents/' + encodeURIComponent(contentId) + '/comments',
      method: 'POST',
      principal,
      body: { body, parentId: parentId ?? null, mentions },
    })
    if (response.ok) await invalidatePublicContentComments(contentId)
    return response
  } catch (error) {
    const rateLimited = socialWriteRateLimitResponse(error, request)
    if (rateLimited) return rateLimited
    if (error instanceof W05SocialClientError) {
      return errorResponse(error.status, error.code, error.message)
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
