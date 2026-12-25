import type { IdentityProvider } from './identity-provider-contract.js'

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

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

const readSetCookies = (headers: Headers): string[] => {
  const enhanced = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof enhanced.getSetCookie === 'function') return enhanced.getSetCookie.call(headers)
  const cookie = headers.get('set-cookie')
  return cookie ? [cookie] : []
}

const withCors = (response: Response, origin: string | null): Response => {
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-allow-credentials', 'true')
  headers.set('vary', 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown | null> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength)
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0 || parsedLength > maxBytes) return null
  }
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel() } catch {}
        return null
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
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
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
  } catch {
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
    if (upstream.status >= 500) return error(503, 'SERVICE_UNAVAILABLE', 'authentication service unavailable', origin)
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
