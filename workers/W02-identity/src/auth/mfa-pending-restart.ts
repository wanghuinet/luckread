import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import type { MfaPendingRestartGrantStore } from './mfa-pending-restart-grant-store.js'
import type { MfaEnrollmentStartStore } from './mfa-enrollment-start-store.js'
import { buildMfaAuditEvent } from './mfa-audit-events.js'
import { resolveBetterAuthPrincipal, type AuthenticatedPrincipal } from './principal.js'

type Principal = Pick<AuthenticatedPrincipal, 'userId' | 'sessionId' | 'accountState'>
type Dependencies = {
  auth: IdentityProvider
  store: MfaPendingRestartGrantStore
  enrollmentStartStore?: MfaEnrollmentStartStore
  resolvePrincipal?: (env: IdentityProviderEnv, request: Request) => Promise<Principal | null>
  now?: () => Date
}

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: { 'cache-control': 'no-store' },
})
const fail = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, status)
const validPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 1 && value.length <= 128 && value.trim().length > 0
const validGrantToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
function newGrantToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
async function resolvePrincipal(env: IdentityProviderEnv, request: Request, auth: IdentityProvider) {
  return resolveBetterAuthPrincipal(env, request, new Date().toISOString(), {
    getSession: headers => auth.getSession(headers, { fresh: true }),
  })
}
async function rateLimit(env: IdentityProviderEnv, userId: string, request: Request): Promise<'ok' | 'limited' | 'unavailable'> {
  const limiter = env.AUTH_SESSION_WRITE_LIMITER
  if (!limiter) return 'unavailable'
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
  try {
    const results = await Promise.all([
      limiter.limit({ key: 'auth-mfa-pending-restart:user:' + userId }),
      limiter.limit({ key: 'auth-mfa-pending-restart:ip:' + ip }),
    ])
    return results.every(result => result.success) ? 'ok' : 'limited'
  } catch {
    return 'unavailable'
  }
}

export async function handleMfaPendingRestartAuthorizeRequest(
  env: IdentityProviderEnv,
  request: Request,
  dependencies: Dependencies,
): Promise<Response> {
  let body: unknown
  try { body = await request.json() } catch { return fail(400, 'VALIDATION_FAILED', 'invalid MFA restart request') }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'currentPassword') ||
      !validPassword((body as { currentPassword?: unknown }).currentPassword)) {
    return fail(422, 'VALIDATION_FAILED', 'current password is required')
  }

  let principal: Principal | null
  try {
    principal = dependencies.resolvePrincipal
      ? await dependencies.resolvePrincipal(env, request)
      : await resolvePrincipal(env, request, dependencies.auth)
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')
  }
  if (!principal) return fail(401, 'UNAUTHENTICATED', 'a valid session is required')
  if (principal.accountState !== 'ACTIVE') return fail(403, 'ACCOUNT_NOT_ACTIVE', 'account is not eligible for MFA changes')

  const budget = await rateLimit(env, principal.userId, request)
  if (budget === 'limited') return fail(429, 'RATE_LIMITED', 'too many requests')
  if (budget !== 'ok') return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')

  try {
    await dependencies.auth.verifyPassword(request.headers, (body as { currentPassword: string }).currentPassword)
  } catch {
    return fail(401, 'PASSWORD_VERIFICATION_FAILED', 'current password could not be verified')
  }

  const now = (dependencies.now ?? (() => new Date()))()
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000)
  const token = newGrantToken()
  try {
    const issueResult = await dependencies.store.issue({
      userId: principal.userId,
      sessionId: principal.sessionId,
      grantHash: await sha256(token),
      now,
      expiresAt,
    })
    if (issueResult === 'RESTART_IN_PROGRESS') {
      return fail(409, 'MFA_RESTART_IN_PROGRESS', 'a restart was recently attempted; wait for its authorization window to expire before trying again')
    }
    if (issueResult === 'SESSION_INVALID') return fail(401, 'UNAUTHENTICATED', 'the current session is no longer active')
    if (issueResult !== 'ISSUED') return fail(409, 'MFA_PENDING_ENROLLMENT_NOT_FOUND', 'no unverified MFA enrollment is available to restart')
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')
  }

  return json({ data: { grantToken: token, expiresAt: expiresAt.toISOString() } })
}

export async function handleMfaPendingRestartRequest(
  env: IdentityProviderEnv,
  request: Request,
  dependencies: Dependencies,
): Promise<Response> {
  let body: unknown
  try { body = await request.json() } catch { return fail(400, 'VALIDATION_FAILED', 'invalid MFA restart request') }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'grantToken' && key !== 'currentPassword') ||
      !validGrantToken((body as { grantToken?: unknown }).grantToken) ||
      !validPassword((body as { currentPassword?: unknown }).currentPassword)) {
    return fail(422, 'VALIDATION_FAILED', 'restart authorization and current password are required')
  }

  let principal: Principal | null
  try {
    principal = dependencies.resolvePrincipal
      ? await dependencies.resolvePrincipal(env, request)
      : await resolvePrincipal(env, request, dependencies.auth)
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')
  }
  if (!principal) return fail(401, 'UNAUTHENTICATED', 'a valid session is required')
  if (principal.accountState !== 'ACTIVE') return fail(403, 'ACCOUNT_NOT_ACTIVE', 'account is not eligible for MFA changes')

  const budget = await rateLimit(env, principal.userId, request)
  if (budget === 'limited') return fail(429, 'RATE_LIMITED', 'too many requests')
  if (budget !== 'ok') return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')

  try {
    await dependencies.auth.verifyPassword(request.headers, (body as { currentPassword: string }).currentPassword)
  } catch {
    return fail(401, 'PASSWORD_VERIFICATION_FAILED', 'current password could not be verified')
  }

  const enrollmentStartStore = dependencies.enrollmentStartStore
  if (!enrollmentStartStore) return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')

  const now = (dependencies.now ?? (() => new Date()))()
  const grantHash = await sha256((body as { grantToken: string }).grantToken)
  const reservationKeyHash = await sha256('mfa-pending-restart-reservation:' + grantHash)
  const event = buildMfaAuditEvent({
    eventType: 'auth.mfa.enrollment_started',
    operationId: 'authMfaEnrollmentStart',
    userId: principal.userId,
    occurredAt: now.toISOString(),
    correlationId: request.headers.get('X-LuckRead-Correlation-Id'),
    causationId: request.headers.get('X-LuckRead-Request-Id'),
    result: 'started',
    reasonCode: 'PENDING_ENROLLMENT_RESTARTED',
    factorState: 'PENDING_VERIFICATION',
    idempotencyKey: 'mfa-pending-restart:' + grantHash,
  })
  let consumed = false
  try {
    consumed = await dependencies.store.consume({
      userId: principal.userId,
      sessionId: principal.sessionId,
      grantHash,
      reservationKeyHash,
      event,
      now,
    })
  } catch {
    return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable')
  }
  if (!consumed) return fail(409, 'MFA_RESTART_AUTHORIZATION_INVALID', 'restart authorization expired or is no longer valid')

  const releaseReservation = async (): Promise<void> => {
    try {
      await enrollmentStartStore.releaseReservationIfNoFactor(principal.userId, reservationKeyHash)
    } catch {
      // Retain the reservation if release cannot be proven safe.
    }
  }

  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')
  headers.set('content-type', 'application/json; charset=utf-8')
  let upstream: Response
  try {
    upstream = await dependencies.auth.handleRequest(new Request('https://luckread.com/api/auth/two-factor/enable', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        password: (body as { currentPassword: string }).currentPassword,
        method: 'totp',
      }),
    }))
  } catch {
    await releaseReservation()
    return fail(503, 'SERVICE_UNAVAILABLE', 'MFA restart unavailable; authorize again before retrying')
  }
  if (!upstream.ok) {
    await releaseReservation()
    const status = upstream.status === 429 ? 429 : upstream.status === 401 ? 401 :
      upstream.status >= 500 ? 503 : 409
    return fail(status, status === 401 ? 'PASSWORD_VERIFICATION_FAILED' :
      status === 429 ? 'RATE_LIMITED' :
      status === 503 ? 'SERVICE_UNAVAILABLE' : 'MFA_RESTART_REJECTED',
    status === 503 ? 'MFA restart unavailable; authorize again before retrying' :
      status === 401 ? 'current password could not be verified' :
      status === 429 ? 'too many requests' : 'the pending MFA enrollment could not be restarted')
  }

  let payload: unknown
  try { payload = await upstream.json() } catch {
    await releaseReservation()
    return fail(503, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'MFA restart response is invalid; check MFA status before retrying')
  }
  const value = payload && typeof payload === 'object'
    ? payload as { method?: unknown; totpURI?: unknown; backupCodes?: unknown }
    : null
  if (value?.method !== 'totp' || typeof value.totpURI !== 'string' ||
      !value.totpURI.startsWith('otpauth://totp/') ||
      !Array.isArray(value.backupCodes) || value.backupCodes.length < 1 ||
      value.backupCodes.length > 32 ||
      !value.backupCodes.every(code => typeof code === 'string' && code.length >= 1 && code.length <= 128)) {
    await releaseReservation()
    return fail(503, 'AUTH_UPSTREAM_RESPONSE_INVALID', 'MFA restart response is invalid; check MFA status before retrying')
  }
  return json({ data: { totpUri: value.totpURI, recoveryCodes: value.backupCodes } })
}
