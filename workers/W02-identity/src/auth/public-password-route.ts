import { createIdentityProvider } from './identity-provider.js'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: { 'cache-control': 'no-store' },
})
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const withCors = (response: Response, origin: string | null) => {
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-allow-credentials', 'true')
  headers.set('access-control-expose-headers', 'X-LuckRead-Session-Token')
  headers.set('vary', 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown | null> {
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    const length = Number(declared)
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) return null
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
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return null }
}

const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const validPassword = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const length = Array.from(value).length
  return length >= 15 && length <= 128
}

const readCookies = (headers: Headers): string[] => {
  const enhanced = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof enhanced.getSetCookie === 'function') return enhanced.getSetCookie.call(headers)
  const cookie = headers.get('set-cookie')
  return cookie ? [cookie] : []
}

export async function handlePublicPasswordRequest(
  request: Request,
  env: IdentityProviderEnv,
  dependencies: { auth?: IdentityProvider } = {},
): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const auth = dependencies.auth ?? createIdentityProvider(env)
  const isReset = url.pathname === '/v1/auth/password/reset/confirm'
  const isChange = url.pathname === '/v1/auth/password/change'
  if (!isReset && !isChange) return error(404, 'NOT_FOUND', 'password route not found', origin)

  if (request.method === 'OPTIONS') {
    if (!origin || !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, idempotency-key',
      'access-control-expose-headers': 'X-LuckRead-Session-Token',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      vary: 'Origin',
    } })
  }
  if (request.method !== 'POST') return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed', origin)
  if (origin && !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
  if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json is required', origin)
  }
  const body = await readBoundedJson(request, 4096)
  if (!isRecord(body)) return error(422, 'VALIDATION_FAILED', 'invalid password request', origin)

  let path: string
  let payload: Record<string, unknown>
  if (isReset) {
    if (Object.keys(body).some(key => key !== 'recoveryToken' && key !== 'newPassword')) {
      return error(400, 'VALIDATION_FAILED', 'unsupported password reset fields', origin)
    }
    if (typeof body.recoveryToken !== 'string' || body.recoveryToken.length < 16 || body.recoveryToken.length > 1024 ||
        !validPassword(body.newPassword)) {
      return error(422, 'VALIDATION_FAILED', 'invalid password reset request', origin)
    }
    const limiter = env.AUTH_SESSION_WRITE_LIMITER
    if (!limiter) return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    const tokenHash = await sha256Hex(body.recoveryToken)
    try {
      const [byIp, byToken] = await Promise.all([
        limiter.limit({ key: 'password-reset-confirm:ip:' + ip }),
        limiter.limit({ key: 'password-reset-confirm:token:' + tokenHash }),
      ])
      if (!byIp.success || !byToken.success) return error(429, 'RATE_LIMITED', 'password reset attempts are temporarily limited', origin)
    } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    }
    path = '/api/auth/reset-password'
    payload = { token: body.recoveryToken, newPassword: body.newPassword }
  } else {
    if (Object.keys(body).some(key => key !== 'currentPassword' && key !== 'newPassword')) {
      return error(400, 'VALIDATION_FAILED', 'unsupported password change fields', origin)
    }
    if (!validPassword(body.currentPassword) || !validPassword(body.newPassword) ||
        !request.headers.get('Idempotency-Key')?.trim()) {
      return error(422, 'VALIDATION_FAILED', 'invalid password change request', origin)
    }
    let current
    try { current = await auth.getSession(request.headers, { fresh: true }) } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    }
    if (!current?.user?.id) return error(401, 'UNAUTHENTICATED', 'a valid session is required', origin)
    const limiter = env.AUTH_SESSION_WRITE_LIMITER
    if (!limiter) return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    try {
      const [byUser, byIp] = await Promise.all([
        limiter.limit({ key: 'password-change:user:' + current.user.id }),
        limiter.limit({ key: 'password-change:ip:' + ip }),
      ])
      if (!byUser.success || !byIp.success) return error(429, 'RATE_LIMITED', 'password changes are temporarily limited', origin)
    } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    }
    path = '/api/auth/change-password'
    payload = { currentPassword: body.currentPassword, newPassword: body.newPassword, revokeOtherSessions: true }
  }

  const headers = new Headers()
  headers.set('content-type', 'application/json')
  headers.set('origin', origin ?? 'https://sso.luckread.com')
  for (const name of ['cookie', 'authorization', 'user-agent', 'accept-language', 'cf-connecting-ip', 'cf-ray', 'idempotency-key']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  let upstream: Response
  try {
    upstream = await auth.handleRequest(new Request('https://luckread-w02.internal' + path, {
      method: 'POST', headers, body: JSON.stringify(payload),
    }))
  } catch {
    return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
  }
  if (!upstream.ok) {
    if (upstream.status === 401 || upstream.status === 403) return error(401, 'UNAUTHENTICATED', isReset ? 'reset token is invalid or expired' : 'current password is incorrect', origin)
    if (upstream.status === 429) return error(429, 'RATE_LIMITED', 'password operation is temporarily limited', origin)
    if (upstream.status >= 500) return error(503, 'SERVICE_UNAVAILABLE', 'password service unavailable', origin)
    return error(422, isReset ? 'RESET_TOKEN_INVALID_OR_EXPIRED' : 'PASSWORD_CHANGE_REJECTED', 'password operation could not be completed', origin)
  }
  const responseHeaders = new Headers({ 'cache-control': 'no-store' })
  for (const cookie of readCookies(upstream.headers)) responseHeaders.append('set-cookie', cookie)
  const token = upstream.headers.get('set-auth-token')?.trim()
  if (token) responseHeaders.set('X-LuckRead-Session-Token', token)
  return withCors(new Response(null, { status: 204, headers: responseHeaders }), origin)
}
