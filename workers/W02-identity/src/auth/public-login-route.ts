import type { IdentityProvider } from './identity-provider-contract.js'
import { isRecord, readBoundedJson, readSetCookies } from './public-route-utils.js'
import { withCredentialedCors as withCors } from './public-cors.js'

type PublicUser = {
  id: string
  email: string
  name: string | null
  emailVerified: boolean
  image: string | null
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

const publicUser = (value: unknown): PublicUser | null => {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.email !== 'string' ||
      typeof value.emailVerified !== 'boolean') return null
  return {
    id: value.id,
    email: value.email,
    name: typeof value.name === 'string' ? value.name : null,
    emailVerified: value.emailVerified,
    image: typeof value.image === 'string' ? value.image : null,
  }
}

const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)

function classifyPublicLoginFailure(error: unknown): {
  errorType: string
  failureClass: string
  errorCode?: string
} {
  const value = error && typeof error === 'object'
    ? error as { name?: unknown; code?: unknown; message?: unknown }
    : {}
  const errorType = typeof value.name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(value.name)
    ? value.name
    : 'UNKNOWN'
  const errorCode = typeof value.code === 'string' &&
    /^(ECONNRESET|ETIMEDOUT|EPIPE|ECONNREFUSED|57P01|08000|08001|08003|08006|53300|57014)$/.test(value.code)
    ? value.code
    : undefined
  const message = typeof value.message === 'string' ? value.message.toLowerCase() : ''
  const failureClass =
    /cannot use a pool after calling end on the pool/.test(message) ? 'POOL_ALREADY_ENDED' :
    /client was closed and is not queryable/.test(message) ? 'CLIENT_ALREADY_CLOSED' :
    /connection terminated unexpectedly/.test(message) ? 'CONNECTION_TERMINATED_UNEXPECTEDLY' :
    /connection terminated/.test(message) ? 'CONNECTION_TERMINATED' :
    /connection timeout|timeout expired|timed out while connecting/.test(message) || errorCode === 'ETIMEDOUT'
      ? 'CONNECTION_TIMEOUT'
      : /timeout|timed out/.test(message) ? 'DATABASE_OPERATION_TIMEOUT'
      : errorCode === 'ECONNRESET' || errorCode === 'EPIPE' ? 'CONNECTION_RESET'
      : errorCode === 'ECONNREFUSED' ? 'CONNECTION_REFUSED'
      : errorCode === '57P01' ? 'DATABASE_ADMIN_SHUTDOWN'
      : errorCode === '53300' ? 'DATABASE_CONNECTION_LIMIT'
      : errorCode === '08000' || errorCode === '08001' || errorCode === '08003' || errorCode === '08006'
        ? 'DATABASE_CONNECTION_EXCEPTION'
        : 'UNCLASSIFIED'
  return { errorType, failureClass, ...(errorCode ? { errorCode } : {}) }
}

function upstreamCode(value: unknown): string | null {
  if (!isRecord(value)) return null
  if (typeof value.code === 'string') return value.code.toUpperCase()
  if (isRecord(value.error) && typeof value.error.code === 'string') return value.error.code.toUpperCase()
  return null
}

export async function handlePublicLoginRequest(request: Request, provider: IdentityProvider): Promise<Response> {
  const origin = request.headers.get('origin')
  if (request.method === 'OPTIONS') {
    if (!origin || !(await provider.isTrustedOrigin(origin))) {
      return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    }
    return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type, x-captcha-response',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      'vary': 'Origin',
    } })
  }
  if (request.method !== 'POST') return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed', origin)
  if (origin && !(await provider.isTrustedOrigin(origin))) {
    return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
  }
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json is required', origin)
  }
  const body = await readBoundedJson(request, 4096)
  if (!isRecord(body)) return error(422, 'VALIDATION_FAILED', 'invalid login request', origin)
  if (Object.keys(body).some((key) => key !== 'identity' && key !== 'credential')) {
    return error(400, 'VALIDATION_FAILED', 'unsupported login fields', origin)
  }
  if (typeof body.identity !== 'string' || typeof body.credential !== 'string' || body.credential.length === 0) {
    return error(422, 'VALIDATION_FAILED', 'invalid login credentials', origin)
  }
  const identity = body.identity.trim().toLowerCase()
  if (identity.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity)) {
    return error(422, 'EMAIL_INVALID', 'invalid email address', origin)
  }

  const headers = new Headers({
    'content-type': 'application/json',
    origin: origin ?? 'https://luckread.com',
  })
  for (const name of ['cf-connecting-ip', 'cf-ray', 'user-agent', 'accept-language', 'x-captcha-response']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  let upstream: Response
  try {
    upstream = await provider.handleRequest(new Request('https://luckread-w02.internal/api/auth/sign-in/email', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: identity, password: body.credential, rememberMe: true }),
    }))
  } catch (cause) {
    console.error(JSON.stringify({
      event: 'w02.public_login.upstream_failed',
      method: 'POST',
      path: '/v1/auth/login',
      ...classifyPublicLoginFailure(cause),
    }))
    return error(503, 'SERVICE_UNAVAILABLE', 'authentication service unavailable', origin)
  }

  let payload: unknown = null
  try { payload = await upstream.clone().json() } catch {}
  if (!upstream.ok) {
    const code = upstreamCode(payload)
    if (upstream.status === 429) return error(429, 'RATE_LIMITED', 'login attempts are temporarily limited', origin)
    if (upstream.status === 401) return error(401, 'UNAUTHENTICATED', 'email or password is incorrect', origin)
    if (upstream.status === 403 && code === 'LOGIN_CHALLENGE_REQUIRED') {
      return error(403, 'LOGIN_CHALLENGE_REQUIRED', 'additional verification is required', origin)
    }
    if (upstream.status === 403 && code === 'EMAIL_NOT_VERIFIED') {
      return error(403, 'EMAIL_NOT_VERIFIED', 'email verification is required', origin)
    }
    if (upstream.status >= 500) {
      const safeCode = code && /^[A-Z0-9_.-]{1,80}$/.test(code) ? code : undefined
      console.error(JSON.stringify({
        event: 'w02.public_login.upstream_unavailable',
        method: 'POST',
        path: '/v1/auth/login',
        upstreamStatus: upstream.status,
        ...(safeCode ? { upstreamErrorCode: safeCode } : {}),
      }))
      return error(503, 'SERVICE_UNAVAILABLE', 'authentication service unavailable', origin)
    }
    if (upstream.status >= 400) return error(upstream.status === 422 ? 422 : 400, 'VALIDATION_FAILED', 'invalid login request', origin)
    return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'invalid authentication response', origin)
  }
  if (!isRecord(payload)) return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'invalid authentication response', origin)

  if (payload.twoFactorRedirect === true) {
    const methods = Array.isArray(payload.twoFactorMethods)
      ? payload.twoFactorMethods.filter((method): method is string => typeof method === 'string')
      : []
    const cookies = readSetCookies(upstream.headers)
    if (!methods.includes('totp') || !cookies.some((cookie) => /two_factor/i.test(cookie))) {
      return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'invalid authentication challenge', origin)
    }
    const responseHeaders = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    for (const cookie of cookies) responseHeaders.append('set-cookie', cookie)
    return withCors(new Response(JSON.stringify({
      data: { challengeRequired: true, methods: ['totp', 'recovery_code'] },
      requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
    }), { status: 202, headers: responseHeaders }), origin)
  }

  const user = publicUser(payload.user)
  const sessionToken = upstream.headers.get('set-auth-token')?.trim() ?? ''
  if (!user || !sessionToken) {
    return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'invalid authentication response', origin)
  }
  const responseHeaders = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'X-LuckRead-Session-Token': sessionToken,
  })
  for (const cookie of readSetCookies(upstream.headers)) responseHeaders.append('set-cookie', cookie)
  return withCors(new Response(JSON.stringify({
    data: { user },
    requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
  }), { status: upstream.status, headers: responseHeaders }), origin)
}
