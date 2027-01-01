import { createIdentityProvider } from './identity-provider.js'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { getW02PostgresRuntime } from '../neon/runtime.js'
import { handleMfaEnrollmentStartRequest } from './mfa-enrollment-start.js'
import { handleMfaPendingRestartAuthorizeRequest, handleMfaPendingRestartRequest } from './mfa-pending-restart.js'
import { handleMfaEnrollmentConfirmRequest } from './mfa-enrollment-confirm.js'
import { handleMfaStatusRequest } from './mfa-status.js'
import { resolveBetterAuthPrincipal } from './principal.js'
import { inspectMfaChallengeSession } from './mfa-challenge-session.js'
import { isRecord, normalizeCookieHeader, readBoundedJson, readSetCookies } from './public-route-utils.js'
import { withCredentialedCors } from './public-cors.js'

type Dependencies = { auth?: IdentityProvider }

const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store' },
})
const withCors = (response: Response, origin: string | null) => withCredentialedCors(response, origin, ['X-LuckRead-Session-Token'])

const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)
const validPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 128 && value.trim().length > 0


export const copyAuthHeaders = (request: Request): Headers => {
  const headers = new Headers()
  for (const name of ['cookie', 'authorization', 'origin', 'referer', 'sec-fetch-site', 'user-agent', 'cf-connecting-ip', 'cf-ray', 'accept-language', 'content-type', 'x-luckread-correlation-id', 'x-luckread-request-id']) {
    const rawValue = request.headers.get(name)
    const value = name === 'cookie' && rawValue ? normalizeCookieHeader(rawValue) : rawValue
    if (value) headers.set(name, value)
  }
  return headers
}
const limit = async (env: IdentityProviderEnv, keys: string[]) => {
  const limiter = env.AUTH_SESSION_WRITE_LIMITER
  if (!limiter) return 'unavailable'
  try {
    const results = await Promise.all(keys.map(key => limiter.limit({ key })))
    return results.every(result => result.success) ? 'ok' : 'limited'
  } catch {
    return 'unavailable'
  }
}
const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
const internalRequest = (request: Request, path: string, body: unknown) => {
  const headers = copyAuthHeaders(request)
  headers.set('X-LuckRead-Caller', 'W02-PUBLIC')
  headers.set('X-LuckRead-Transport-Version', '1.0')
  headers.set('content-type', 'application/json')
  const idempotency = request.headers.get('Idempotency-Key')
  if (idempotency) headers.set('Idempotency-Key', idempotency)
  return new Request('https://luckread-w02.internal' + path, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
}

export async function handlePublicMfaRequest(
  request: Request,
  env: IdentityProviderEnv,
  dependencies: Dependencies = {},
): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const isStatusGet = url.pathname === '/v1/auth/mfa/status' && request.method === 'GET'
  const diagnostic = (stage: string) => {
    if (isStatusGet) console.info(JSON.stringify({ event: 'auth.mfa.status.diagnostic', stage }))
  }
  diagnostic('public_ingress_started')
  const auth = dependencies.auth ?? createIdentityProvider(env)
  diagnostic('identity_provider_ready')
  const routes = new Set([
    '/v1/auth/mfa/status',
    '/v1/auth/mfa/enrollment',
    '/v1/auth/mfa/pending/authorize',
    '/v1/auth/mfa/pending/restart',
    '/v1/auth/mfa/enrollment/confirm',
    '/v1/auth/mfa/challenge/verify',
    '/v1/auth/mfa/disable',
    '/v1/auth/mfa/recovery-codes/rotate',
  ])
  if (!routes.has(url.pathname)) return error(404, 'NOT_FOUND', 'MFA route not found', origin)

  if (request.method === 'OPTIONS') {
    if (!origin || !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, idempotency-key',
      'access-control-expose-headers': 'X-LuckRead-Session-Token',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      vary: 'Origin',
    } })
  }
  if (origin && !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)

  if (request.method !== 'GET' && request.method !== 'POST') return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed', origin)
  if (request.method === 'POST' && request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json is required', origin)
  }
  let postgres: ReturnType<typeof getW02PostgresRuntime>
  diagnostic('postgres_runtime_initialization_started')
  try {
    postgres = getW02PostgresRuntime(env)
    diagnostic('postgres_runtime_initialized')
  } catch {
    return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)
  }

  if (url.pathname === '/v1/auth/mfa/status' && request.method === 'GET') {
    const internal = internalRequest(request, '/internal/auth/mfa/status', {})
    diagnostic('private_status_handler_started')
    const response = await handleMfaStatusRequest(env, internal, { store: postgres.mfaStatusStore })
    diagnostic('private_status_handler_completed')
    return withCors(response, origin)
  }

  if (url.pathname === '/v1/auth/mfa/pending/authorize' && request.method === 'POST') {
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA restart authorization request', origin)
    const response = await handleMfaPendingRestartAuthorizeRequest(env, internalRequest(request, '/internal/auth/mfa/pending/authorize', body), {
      store: postgres.mfaPendingRestartGrantStore,
      auth,
    })
    return withCors(response, origin)
  }

  if (url.pathname === '/v1/auth/mfa/pending/restart' && request.method === 'POST') {
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA restart request', origin)
    const response = await handleMfaPendingRestartRequest(env, internalRequest(request, '/internal/auth/mfa/pending/restart', body), {
      store: postgres.mfaPendingRestartGrantStore,
      enrollmentStartStore: postgres.mfaEnrollmentStartStore,
      auth,
    })
    return withCors(response, origin)
  }

  if (url.pathname === '/v1/auth/mfa/enrollment' && request.method === 'POST') {
    const key = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9._:-]{16,255}$/.test(key)) return error(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required', origin)
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA enrollment request', origin)
    if (!isRecord(body) || Object.keys(body).some(k => k !== 'currentPassword') || !validPassword(body.currentPassword)) {
      return error(422, 'VALIDATION_FAILED', 'current password is required', origin)
    }
    const internal = internalRequest(request, '/internal/auth/mfa/enrollment/start', { currentPassword: body.currentPassword })
    const response = await handleMfaEnrollmentStartRequest(env, internal, {
      store: postgres.mfaEnrollmentStartStore,
      auth,
    })
    return withCors(response, origin)
  }

  if (url.pathname === '/v1/auth/mfa/enrollment/confirm' && request.method === 'POST') {
    const key = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9._:-]{16,255}$/.test(key)) return error(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required', origin)
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA confirmation request', origin)
    if (!isRecord(body) || Object.keys(body).some(k => k !== 'code') || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) {
      return error(422, 'VALIDATION_FAILED', 'a six-digit TOTP code is required', origin)
    }
    const internal = internalRequest(request, '/internal/auth/mfa/enrollment/confirm', { code: body.code })
    const response = await handleMfaEnrollmentConfirmRequest(env, internal, {
      store: postgres.mfaEnrollmentConfirmStore,
      receiptStore: postgres.mfaAuditOperationReceiptStore,
      statusStore: postgres.mfaStatusStore,
      auth,
    })
    return withCors(response, origin)
  }

  if (url.pathname === '/v1/auth/mfa/challenge/verify' && request.method === 'POST') {
    const key = request.headers.get('Idempotency-Key')?.trim() ?? ''
    if (!/^[A-Za-z0-9._:-]{16,255}$/.test(key)) return error(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required', origin)
    const challengeSession = await inspectMfaChallengeSession(request, auth)
    if (!challengeSession.ok) {
      // Safe reason enum only: never log cookie values, session identifiers, or tokens.
      console.warn(JSON.stringify({
        event: 'auth.mfa.challenge_session_rejected',
        reason: challengeSession.reason,
      }))
      if (challengeSession.reason === 'session_lookup_unavailable') {
        return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)
      }
      return error(401, 'MFA_CHALLENGE_REQUIRED', 'a valid MFA sign-in challenge is required', origin)
    }
    console.info(JSON.stringify({ event: 'auth.mfa.challenge_session_accepted' }))
    const cookieHeader = normalizeCookieHeader(request.headers.get('cookie') ?? '')
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA challenge request', origin)
    if (!isRecord(body) || Object.keys(body).some(k => k !== 'code' && k !== 'method') ||
        typeof body.code !== 'string' || typeof body.method !== 'string') {
      return error(422, 'VALIDATION_FAILED', 'MFA code and method are required', origin)
    }
    const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    const cookieHash = await sha256(cookieHeader)
    const budget = await limit(env, ['mfa-challenge:ip:' + ip, 'mfa-challenge:cookie:' + cookieHash])
    if (budget === 'limited') return error(429, 'RATE_LIMITED', 'Too many requests', origin)
    if (budget !== 'ok') return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)

    let path: string
    let payload: Record<string, unknown>
    if (body.method === 'totp' && /^\d{6}$/.test(body.code)) {
      path = '/api/auth/two-factor/verify-totp'
      payload = { code: body.code, trustDevice: false }
    } else if (body.method === 'recovery_code' && body.code.length >= 1 && body.code.length <= 128 && /^[\x21-\x7E]+$/.test(body.code)) {
      path = '/api/auth/two-factor/verify-backup-code'
      payload = { code: body.code, disableSession: false, trustDevice: false }
    } else {
      return error(422, 'VALIDATION_FAILED', 'MFA code format or method is invalid', origin)
    }
    let upstream: Response
    try {
      upstream = await auth.handleRequest(new Request('https://luckread-w02.internal' + path, {
        method: 'POST', headers: copyAuthHeaders(request), body: JSON.stringify(payload),
      }))
    } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)
    }
    if (!upstream.ok) {
      // Status-only telemetry separates challenge/session rejection from the
      // Better Auth verifier without exposing credentials or upstream payloads.
      console.warn(JSON.stringify({
        event: 'auth.mfa.challenge_verification_rejected',
        upstreamStatus: upstream.status,
      }))
      if (upstream.status === 429) return error(429, 'RATE_LIMITED', 'Too many requests', origin)
      if (upstream.status === 401) return error(401, 'MFA_VERIFICATION_FAILED', 'MFA verification failed', origin)
      return error(upstream.status >= 500 ? 503 : 400, 'MFA_OPERATION_REJECTED', 'MFA verification failed', origin)
    }
    let result: unknown
    try { result = await upstream.clone().json() } catch { return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'MFA verification response is invalid', origin) }
    const user = isRecord(result) && isRecord(result.user) ? result.user : null
    const token = upstream.headers.get('set-auth-token')?.trim() ?? ''
    if (!user || typeof user.id !== 'string' || typeof user.email !== 'string' ||
        typeof user.emailVerified !== 'boolean' || !token || token.length > 8192) {
      return error(502, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'MFA verification response is invalid', origin)
    }
    const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'X-LuckRead-Session-Token': token })
    for (const cookie of readSetCookies(upstream.headers)) headers.append('set-cookie', cookie)
    return withCors(new Response(JSON.stringify({
      data: { authenticated: true, user: {
        id: user.id, email: user.email, emailVerified: user.emailVerified,
        name: typeof user.name === 'string' ? user.name : null,
        image: typeof user.image === 'string' ? user.image : null,
      } },
      requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
    }), { status: 200, headers }), origin)
  }

  if ((url.pathname === '/v1/auth/mfa/disable' || url.pathname === '/v1/auth/mfa/recovery-codes/rotate') && request.method === 'POST') {
    const body = await readBoundedJson(request, 4096)
    if (body === null) return error(422, 'VALIDATION_FAILED', 'invalid MFA factor request', origin)
    if (!isRecord(body) || Object.keys(body).some(k => k !== 'currentPassword' && k !== 'code') ||
        !validPassword(body.currentPassword) || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) {
      return error(422, 'VALIDATION_FAILED', 'current password and a six-digit TOTP code are required', origin)
    }
    let principal
    try { principal = await resolveBetterAuthPrincipal(env, request) } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)
    }
    if (!principal) return error(401, 'UNAUTHENTICATED', 'a valid session is required', origin)
    if (principal.accountState !== 'ACTIVE') return error(403, 'ACCOUNT_NOT_ACTIVE', 'the account is not eligible for MFA changes', origin)
    let status
    try { status = await postgres.mfaStatusStore.read(principal.userId, new Date()) } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)
    }
    if (!status?.enabled || !status.verified || !status.enrolledAt) return error(409, 'MFA_NOT_ENABLED', 'a verified MFA factor is required', origin)
    const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    const operation = url.pathname.endsWith('/disable') ? 'disable' : 'rotate'
    const budget = await limit(env, ['mfa-factor:user:' + principal.userId, 'mfa-factor:ip:' + ip, 'mfa-factor:operation:' + operation])
    if (budget === 'limited') return error(429, 'RATE_LIMITED', 'Too many requests', origin)
    if (budget !== 'ok') return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin)

    let stepUp: Response
    try {
      stepUp = await auth.handleRequest(new Request('https://luckread-w02.internal/api/auth/two-factor/verify-totp', {
        method: 'POST', headers: copyAuthHeaders(request),
        body: JSON.stringify({ code: body.code, trustDevice: false }),
      }))
    } catch { return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin) }
    if (!stepUp.ok) return error(stepUp.status === 429 ? 429 : stepUp.status >= 500 ? 503 : 401, 'MFA_VERIFICATION_FAILED', 'MFA verification failed', origin)

    if (operation === 'disable') {
      let disabled: Response
      try {
        disabled = await auth.handleRequest(new Request('https://luckread-w02.internal/api/auth/two-factor/disable', {
          method: 'POST', headers: copyAuthHeaders(request), body: JSON.stringify({ password: body.currentPassword }),
        }))
      } catch { return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin) }
      if (!disabled.ok) return error(disabled.status === 429 ? 429 : disabled.status >= 500 ? 503 : 400, 'MFA_OPERATION_REJECTED', 'MFA could not be disabled', origin)
      return withCors(new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }), origin)
    }

    let generated: Response
    try {
      generated = await auth.handleRequest(new Request('https://luckread-w02.internal/api/auth/two-factor/generate-backup-codes', {
        method: 'POST', headers: copyAuthHeaders(request), body: JSON.stringify({ password: body.currentPassword }),
      }))
    } catch { return error(503, 'SERVICE_UNAVAILABLE', 'MFA service unavailable', origin) }
    if (!generated.ok) return error(generated.status === 429 ? 429 : generated.status >= 500 ? 503 : 400, 'MFA_OPERATION_REJECTED', 'Recovery codes could not be rotated', origin)
    let payload: unknown
    try { payload = await generated.json() } catch { return error(503, 'SERVICE_UNAVAILABLE', 'Recovery codes could not be rotated', origin) }
    if (!isRecord(payload) || !Array.isArray(payload.backupCodes) || payload.backupCodes.length < 1 ||
        payload.backupCodes.length > 32 || !payload.backupCodes.every(v => typeof v === 'string' && v.length >= 1 && v.length <= 128)) {
      return error(503, 'SERVICE_UNAVAILABLE', 'Recovery codes could not be rotated', origin)
    }
    return withCors(json({ data: { recoveryCodes: payload.backupCodes }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }), origin)
  }

  return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed', origin)
}
