import { readBoundedJsonBody } from '@/lib/bounded-request-body'
import { TrafficLimitError, enforceW01WriteAccountRateLimit, enforceW01WriteEndpointRateLimit } from '../../../../../auth/traffic-limit.js'
import {
  resolveSocialProfileIdentityId,
  callW05Social,
  resolveCookieSocialPrincipal,
  W05SocialClientError,
} from '../../../../../social/w05-social-client.js'
import { TrafficLimitError, enforceW01WriteRateLimit, rateLimitResponse } from '../../../../../auth/traffic-limit.js'

const errorResponse = (status: number, code: string, message: string) =>
  Response.json(
    { error: { code, message, details: {} }, requestId: `req_${crypto.randomUUID()}` },
    { status: code === 'VALIDATION_FAILED' && status === 400 ? 422 : status, headers: { 'cache-control': 'no-store' } },
  )

export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal

    const url = new URL(request.url)
    const cursorValues = url.searchParams.getAll('cursor')
    const limitValues = url.searchParams.getAll('limit')
    let invalidQuery = false
    url.searchParams.forEach((_value, key) => {
      if (key !== 'cursor' && key !== 'limit') invalidQuery = true
    })
    if (invalidQuery || cursorValues.length > 1 || limitValues.length > 1) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid muted-user list query')
    }

    const cursor = cursorValues[0]
    const limit = limitValues[0]
    if (cursor !== undefined && (!cursor.trim() || cursor.length > 2048)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid cursor')
    }
    if (limit !== undefined && !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit.trim())) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid limit')
    }

    const query = new URLSearchParams()
    if (cursor !== undefined) query.set('cursor', cursor)
    if (limit !== undefined) query.set('limit', limit.trim())
    const suffix = query.toString() ? '?' + query.toString() : ''
    return await callW05Social({
      request,
      pathname: '/internal/social/interactions/mutes' + suffix,
      method: 'GET',
      principal,
    })
  } catch (error) {
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    await enforceW01WriteRateLimit(request)
    const principal = await resolveCookieSocialPrincipal(request)
    if (principal instanceof Response) return principal
    await enforceW01WriteAccountRateLimit(principal.userId)
    await enforceW01WriteEndpointRateLimit('socialMuteCreate')
    const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!idempotencyKey) return errorResponse(428, 'PRECONDITION_REQUIRED', 'Idempotency-Key is required')
    if (idempotencyKey.length > 256) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')
    const parsed = await readBoundedJsonBody(request, 4096)
    if (parsed.ok === false) return errorResponse(parsed.status, parsed.code, 'Invalid request body')
    const body: unknown = parsed.value
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse(422, 'VALIDATION_FAILED', 'Invalid request body')
    }
    const targetUserId = (body as { targetUserId?: unknown }).targetUserId
    if (typeof targetUserId !== 'string' || !targetUserId.trim()) {
      return errorResponse(422, 'VALIDATION_FAILED', 'targetUserId is required')
    }
    const socialTargetUserId = await resolveSocialProfileIdentityId(targetUserId)
    return await callW05Social({
      request,
      pathname: '/internal/social/interactions/mutes',
      method: 'POST',
      principal,
      body: { targetUserId: socialTargetUserId },
    })
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    if (error instanceof W05SocialClientError) return errorResponse(error.status, error.code, error.message)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Social service unavailable')
  }
}
