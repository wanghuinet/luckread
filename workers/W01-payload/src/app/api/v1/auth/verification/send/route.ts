import { getCloudflareContext } from '@opennextjs/cloudflare'
import {
  enforceAuthRateLimit,
  TrafficLimitError,
  rateLimitResponse,
} from '../../../../../../auth/traffic-limit.js'
import { proxyBetterAuth } from '../../../../../../auth/w02-session-client.js'
import { evaluateRegistrationIngressGate } from '../../../../../../auth/registration-ingress-gate.js'

const MAX_VERIFICATION_REQUEST_BYTES = 2048

class VerificationRequestTooLargeError extends Error {
  constructor() {
    super('verification request body too large')
    this.name = 'VerificationRequestTooLargeError'
  }
}

/** Parse the small resend DTO without buffering an attacker-controlled body. */
async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength)
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0) throw new Error('INVALID_CONTENT_LENGTH')
    if (parsedLength > MAX_VERIFICATION_REQUEST_BYTES) throw new VerificationRequestTooLargeError()
  }
  if (!request.body) throw new Error('EMPTY_BODY')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_VERIFICATION_REQUEST_BYTES) {
        try { await reader.cancel() } catch { /* preserve size rejection */ }
        throw new VerificationRequestTooLargeError()
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

const UPSTREAM_PRIVACY_NOOP_CODES = new Set([
  'USER_NOT_FOUND',
  'EMAIL_ALREADY_VERIFIED',
  'USER_ALREADY_VERIFIED',
])

const errorResponse = (status: number, code: string, message: string) => Response.json({
  error: { code, message, details: {} },
  requestId: crypto.randomUUID(),
}, {
  status,
  headers: { 'cache-control': 'no-store' },
})

async function readUpstreamDiagnosticCode(response: Response): Promise<string | null> {
  try {
    const payload: unknown = await response.clone().json()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
    const root = payload as Record<string, unknown>
    const nested = root.error && typeof root.error === 'object' && !Array.isArray(root.error)
      ? root.error as Record<string, unknown>
      : null
    const candidate = nested?.code ?? root.code ?? root.errorCode
    if (typeof candidate !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(candidate)) return null
    return candidate.toUpperCase()
  } catch {
    return null
  }
}

/**
 * Public v1 resend entry. Better Auth stays behind W02 and the general auth
 * proxy blocks direct use of send-verification-email so this rate-limited edge
 * remains the only public resend path.
 */
export async function POST(request: Request): Promise<Response> {
  let context: Awaited<ReturnType<typeof getCloudflareContext>>
  try {
    context = await getCloudflareContext({ async: true })
  } catch {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证邮件服务暂时不可用，请稍后重试。')
  }
  const env = context.env as unknown as {
    REGISTRATION_INGRESS_MODE?: string
    REGISTRATION_INTERNAL_TEST_TOKEN?: string
  }
  const ingress = evaluateRegistrationIngressGate({
    mode: env.REGISTRATION_INGRESS_MODE,
    expectedToken: env.REGISTRATION_INTERNAL_TEST_TOKEN,
    suppliedToken: request.headers.get('x-luckread-internal-registration-token'),
  })
  if (ingress.allowed === false) {
    return errorResponse(ingress.status, ingress.code, '验证邮件服务暂时不可用，请稍后重试。')
  }

  const clientIp = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
  const cfRay = request.headers.get('cf-ray') ?? null
  try {
    await enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER', ['ip:' + clientIp])
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    console.error(JSON.stringify({
      event: 'auth.email_verification.rate_limit_failure',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_RATE_LIMIT_FAILURE',
      cfRay,
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证邮件服务暂时不可用，请稍后重试。')
  }

  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    return errorResponse(415, 'UNSUPPORTED_MEDIA_TYPE', '验证邮件请求必须使用 application/json。')
  }

  let body: unknown
  try {
    body = await readBoundedJson(request)
  } catch (error) {
    if (error instanceof VerificationRequestTooLargeError) {
      return errorResponse(413, 'REQUEST_TOO_LARGE', '验证邮件请求过大。')
    }
    return errorResponse(422, 'VALIDATION_FAILED', '验证邮件请求格式无效，请检查邮箱地址。')
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse(422, 'VALIDATION_FAILED', '验证邮件请求格式无效，请检查邮箱地址。')
  }

  const identity = (body as { identity?: unknown }).identity
  if (
    typeof identity !== 'string' ||
    identity.trim().length === 0 ||
    identity.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.trim())
  ) {
    return errorResponse(422, 'VALIDATION_FAILED', '验证邮件请求格式无效，请检查邮箱地址。')
  }

  try {
    // This is a public, rate-limited resend flow keyed by the supplied email.
    // Do not forward a browser session: Better Auth otherwise treats the call
    // as authenticated and rejects it when the session email differs from the
    // requested recipient (EMAIL_MISMATCH). Keep all other request headers.
    const upstreamHeaders = new Headers(request.headers)
    upstreamHeaders.delete('cookie')
    upstreamHeaders.delete('x-luckread-internal-registration-token')
    const upstreamRequest = new Request(request.url, {
      method: request.method,
      headers: upstreamHeaders,
    })
    const upstream = await proxyBetterAuth(upstreamRequest, '/send-verification-email', {
      body: {
        email: identity.trim().toLowerCase(),
        callbackURL: 'https://luckread.com/login?verified=1',
      },
    })
    const upstreamCode = await readUpstreamDiagnosticCode(upstream)

    // This is only the W02 endpoint outcome. Actual provider acceptance is
    // logged by W02 with a provider message ID when available.
    console.info(JSON.stringify({
      event: 'auth.email_verification.upstream_response',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_UPSTREAM_RESPONSE',
      cfRay,
      upstreamStatus: upstream.status,
      upstreamCode,
    }))

    if (upstream.status === 429) {
      return errorResponse(429, 'RATE_LIMITED', '验证邮件请求过于频繁，请稍后再试。')
    }
    if (upstream.status >= 500) {
      console.error(JSON.stringify({
        event: 'auth.email_verification.upstream_failure',
        diagnosticCode: 'AUTH_EMAIL_VERIFICATION_UPSTREAM_FAILURE',
        cfRay,
        upstreamStatus: upstream.status,
        upstreamCode,
      }))
      return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证邮件服务暂时不可用，请稍后重试。')
    }

    // Preserve Better Auth's account-enumeration protection for expected
    // no-op outcomes, including older versions that returned a 4xx code.
    if (!upstream.ok && UPSTREAM_PRIVACY_NOOP_CODES.has(upstreamCode ?? '')) {
      return new Response(null, {
        status: 202,
        headers: { 'cache-control': 'no-store' },
      })
    }

    // Do not convert unrelated 4xx/redirects into "accepted": that hid invalid
    // origin and integration errors from the caller while no mail was sent.
    if (!upstream.ok) {
      console.warn(JSON.stringify({
        event: 'auth.email_verification.upstream_rejection',
        diagnosticCode: 'AUTH_EMAIL_VERIFICATION_UPSTREAM_REJECTION',
        cfRay,
        upstreamStatus: upstream.status,
        upstreamCode,
      }))
      return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证邮件服务暂时不可用，请稍后重试。')
    }

    return new Response(null, {
      status: 202,
      headers: { 'cache-control': 'no-store' },
    })
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.email_verification.proxy_failure',
      diagnosticCode: 'AUTH_EMAIL_VERIFICATION_PROXY_FAILURE',
      cfRay,
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证邮件服务暂时不可用，请稍后重试。')
  }
}
