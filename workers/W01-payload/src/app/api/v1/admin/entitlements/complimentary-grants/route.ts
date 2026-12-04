import {
  callW07Subscription,
  W07SubscriptionClientError,
} from '../../../../../../subscription/w07-subscription-client.js'
import {
  callW08Creator,
  creatorServiceUnavailable,
} from '../../../../../../auth/w08-creator-client.js'
import { resolveCookieContentPrincipal } from '../../../../../../content/w03-content-client.js'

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

async function post(request: Request): Promise<Response> {
  const principal = await resolveCookieContentPrincipal(request)
  if (principal instanceof Response) return principal
  if (!principal.userId || !principal.layer) return jsonError(401, 'UNAUTHENTICATED', 'Authentication required')
  if (!['L7', 'L8'].includes(principal.layer)) return jsonError(403, 'PERMISSION_DENIED', 'Permission denied')
  const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!idempotencyKey || idempotencyKey.length > 128) return jsonError(400, 'VALIDATION_FAILED', 'Idempotency-Key is required')

  let authorization: Response
  try {
    authorization = await callW08Creator(
      new Request(request.url, {
        method: 'POST',
        headers: new Headers(request.headers),
        body: JSON.stringify({ action: 'entitlement.grant.complimentary', resourceType: 'EntitlementGrant' }),
      }),
      '/internal/authz/check-permission',
      'POST',
    )
  } catch (error) {
    return creatorServiceUnavailable(error)
  }
  if (!authorization.ok) return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  const payload: unknown = await authorization.json().catch((): null => null)
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }
  const decision = payload as Record<string, unknown>
  if (decision.decision === 'DENY') return jsonError(403, 'PERMISSION_DENIED', 'Permission denied')
  if (decision.decision !== 'ALLOW' ||
      decision.action !== 'entitlement.grant.complimentary' ||
      decision.resourceType !== 'EntitlementGrant' ||
      decision.policyVersion !== 'casl-l0-l8-v1' ||
      decision.layer !== principal.layer) {
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Authorization service unavailable')
  }

  const parsed = await readBoundedJson(request, 16_384)
  if (parsed.ok === false) return parsed.response
  if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
    return jsonError(400, 'VALIDATION_FAILED', 'Invalid complimentary grant request')
  }
  const body = parsed.value as Record<string, unknown>
  const allowed = new Set(['beneficiaryId', 'creatorId', 'entitlementKey', 'expiresAt', 'reason'])
  if (Object.keys(body).length !== allowed.size || Object.keys(body).some(key => !allowed.has(key)) ||
      typeof body.beneficiaryId !== 'string' || typeof body.creatorId !== 'string' ||
      typeof body.entitlementKey !== 'string' || typeof body.expiresAt !== 'string' ||
      typeof body.reason !== 'string') {
    return jsonError(400, 'VALIDATION_FAILED', 'Invalid complimentary grant request')
  }
  try {
    return await callW07Subscription({
      request,
      pathname: '/internal/entitlements/complimentary-grants',
      method: 'POST',
      principal,
      body,
    })
  } catch (error) {
    if (error instanceof W07SubscriptionClientError) {
      return jsonError(error.status, error.code, 'Complimentary entitlement service unavailable')
    }
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Complimentary entitlement service unavailable')
  }
}

export async function POST(request: Request): Promise<Response> {
  return post(request)
}

export async function GET(): Promise<Response> {
  return new Response(null, { status: 405, headers: { Allow: 'POST', 'cache-control': 'no-store' } })
}

export const dynamic = 'force-dynamic'
