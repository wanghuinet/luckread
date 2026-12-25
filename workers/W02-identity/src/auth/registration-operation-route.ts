import { createProblemResponse } from './problem-response.js'
import developmentPolicy from '../../../../artifacts/mapping-0/priv004-approved-policy-instance-2026-09-27.json'
import productionPolicy from '../../../../artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json'
import type { IdentityProviderEnv } from './identity-provider-contract.js'
import { isRecord } from './public-route-utils.js'
import { RegistrationPrepareError, prepareRegistrationIdentity } from './registration-prepare.js'
import { isReservedUsername, normalizeUsernameCandidate } from './username-policy.js'
import { createRegistrationPayloadFingerprints } from './registration-fingerprint.js'
import { enforceRegistrationAbuseBudget, verifyRegistrationChallenge, RegistrationAbuseGuardError } from './registration-abuse-guard.js'
import {
  RegistrationOperationStoreError,
} from '../neon/registration-operation-postgres.js'
import { RegistrationConsentStoreError } from '../neon/registration-consent-postgres.js'
import { executeRegistrationOperation } from '../neon/registration-operation-command.js'
import { consumeGlobalRegistrationBudget } from '../neon/registration-global-budget-postgres.js'
import { ensureBaseUserRolePostgres } from '../neon/role-assignment-postgres.js'
import type { RegistrationIdentity } from './registration-rollback-store.js'

type RegistrationOperationStore = Parameters<typeof executeRegistrationOperation>[0]['store']
type RegistrationRollbackStore = Parameters<typeof prepareRegistrationIdentity>[0]['store']
type RegistrationConsentWriter = {
  commit(input: {
    consentRecordId: string
    userId: string
    policyVersion: string
    retentionUntil: string
    sourceAuthority: string
  }): Promise<void>
}

export type RegistrationOperationRouteRuntime = {
  pool: Parameters<typeof consumeGlobalRegistrationBudget>[0]
  registrationOperationStore: RegistrationOperationStore
  registrationRollbackStore: RegistrationRollbackStore
  registrationConsentWriter: RegistrationConsentWriter
}

type RegistrationPolicy = {
  policyId: string
  policyVersion: string
  scope: { operationId: string; purpose: string; environment: string }
  environment: string
  status: string
  effectiveFrom: string
  effectiveTo: string | null
  retentionClass: string
  rule: { mode: string; durationSeconds: number }
  sourceAuthority: string
  usage: { productionUse: boolean }
}

type RegistrationRequest = {
  identityType: 'email'
  identity: string
  credential: string
  username: string
  consent: { purpose: 'ACCOUNT_REGISTRATION'; policyVersion: string }
}

type AuthHandler = (request: Request) => Promise<Response>

async function recoverPendingIdentityAfterSignupFailure(input: {
  request: Request
  authHandler: AuthHandler
  store: RegistrationRollbackStore
}): Promise<string | null> {
  let body: unknown
  try {
    body = await input.request.clone().json()
  } catch {
    return null
  }
  if (!isRecord(body) || typeof body.email !== 'string' || typeof body.password !== 'string' ||
      typeof body.username !== 'string') return null

  const email = body.email.trim().toLowerCase()
  let identity: RegistrationIdentity | null
  try {
    identity = await input.store.findIdentityByEmail(email)
  } catch {
    throw new Error('REGISTRATION_IDENTITY_RECOVERY_UNAVAILABLE')
  }
  if (!identity || identity.accountState !== 'PENDING_VERIFICATION' || identity.emailVerified ||
      identity.username?.trim() !== body.username.trim()) return null

  const headers = new Headers({ 'content-type': 'application/json' })
  headers.set('origin', input.request.headers.get('origin') ?? new URL(input.request.url).origin)
  for (const name of ['user-agent', 'x-forwarded-for', 'cf-connecting-ip', 'cf-ray', 'accept-language', 'referer']) {
    const value = input.request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const signInRequest = new Request(new URL('/api/auth/sign-in/email', input.request.url), {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password: body.password }),
  })
  let signInResponse: Response
  let signInPayload: unknown
  try {
    signInResponse = await input.authHandler(signInRequest)
    signInPayload = await signInResponse.clone().json()
  } catch {
    throw new Error('REGISTRATION_CREDENTIAL_RECOVERY_UNAVAILABLE')
  }
  const nested = isRecord(signInPayload) && isRecord(signInPayload.error) ? signInPayload.error : signInPayload
  const signInErrorCode = isRecord(nested) && typeof nested.code === 'string' ? nested.code : null
  if (signInResponse.ok) {
    const headerBag = signInResponse.headers as Headers & { getSetCookie?: () => string[] }
    const setCookies = headerBag.getSetCookie?.() ?? []
    const singleCookie = signInResponse.headers.get('set-cookie')
    if (setCookies.length === 0 && singleCookie) setCookies.push(singleCookie)
    const cookie = setCookies
      .flatMap((value) => value.split(/,(?=\s*[^;,=\s]+=)/))
      .map((part) => part.split(';', 1)[0].trim())
      .filter(Boolean)
      .join('; ')
    if (cookie) {
      try {
        await input.authHandler(new Request(new URL('/api/auth/sign-out', input.request.url), {
          method: 'POST',
          headers: {
            origin: input.request.headers.get('origin') ?? new URL(input.request.url).origin,
            cookie,
          },
        }))
      } catch {
        // The unexpected session is never returned to the caller.
      }
    }
    return null
  }
  if (signInResponse.status !== 403 || signInErrorCode !== 'EMAIL_NOT_VERIFIED') return null
  return identity.id
}

function createRegistrationAuthHandler(input: {
  authHandler: AuthHandler
  store: RegistrationRollbackStore
}): AuthHandler {
  return async (authRequest) => {
    if (new URL(authRequest.url).pathname !== '/api/auth/sign-up/email') {
      return input.authHandler(authRequest)
    }
    let response: Response
    try {
      response = await input.authHandler(authRequest)
    } catch (error) {
      const recoveredUserId = await recoverPendingIdentityAfterSignupFailure({
        request: authRequest,
        authHandler: input.authHandler,
        store: input.store,
      })
      if (recoveredUserId) return Response.json({ user: { id: recoveredUserId } })
      throw error
    }
    if (response.ok || (response.status !== 409 && response.status < 500)) return response
    const recoveredUserId = await recoverPendingIdentityAfterSignupFailure({
      request: authRequest,
      authHandler: input.authHandler,
      store: input.store,
    })
    if (recoveredUserId) return Response.json({ user: { id: recoveredUserId } })
    if (response.status >= 500) throw new Error('REGISTRATION_SIGNUP_OUTCOME_UNKNOWN')
    return response
  }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => {
  if (isRecord(body) && isRecord(body.error) && typeof body.error.code === 'string') {
    return createProblemResponse({
      code: body.error.code,
      status,
      detail: typeof body.error.message === 'string' ? body.error.message : undefined,
      instance: '/api/v1/auth/register',
      headers,
    })
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })
}

class RegistrationBodyTooLargeError extends Error {
  constructor() {
    super('registration request body too large')
    this.name = 'RegistrationBodyTooLargeError'
  }
}

/** Read JSON with a hard streaming cap; Content-Length is only an early hint. */
async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength)
    if (!Number.isSafeInteger(parsedLength) || parsedLength < 0) throw new Error('INVALID_CONTENT_LENGTH')
    if (parsedLength > 8192) throw new RegistrationBodyTooLargeError()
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
      if (total > 8192) {
        try { await reader.cancel() } catch { /* preserve size rejection */ }
        throw new RegistrationBodyTooLargeError()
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

const hasOnlyKeys = (value: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key))

function resolvePolicy(env: IdentityProviderEnv, now: Date): {
  policyVersion: string
  retentionDurationSeconds: number
  sourceAuthority: string
} {
  const runtime = env.CLOUDFLARE_ENV?.trim().toLowerCase()
  if (runtime !== 'development' && runtime !== 'production') {
    throw new Error('REGISTRATION_POLICY_ENVIRONMENT_UNRESOLVED')
  }
  const policy = (runtime === 'production' ? productionPolicy : developmentPolicy) as RegistrationPolicy
  const expectedEnvironment = runtime === 'production' ? 'PRODUCTION' : 'DEVELOPMENT'
  const effectiveFrom = Date.parse(policy.effectiveFrom)
  const effectiveTo = policy.effectiveTo === null ? Number.POSITIVE_INFINITY : Date.parse(policy.effectiveTo)
  if (
    policy.policyId !== (runtime === 'production'
      ? 'PRIV-004-ACCOUNT-REGISTRATION-PROD'
      : 'PRIV-004-ACCOUNT-REGISTRATION-DEV-TEMP') ||
    policy.status !== 'APPROVED' ||
    policy.environment !== expectedEnvironment ||
    policy.scope?.environment !== expectedEnvironment ||
    policy.scope?.operationId !== 'authRegister' ||
    policy.scope?.purpose !== 'ACCOUNT_REGISTRATION' ||
    policy.retentionClass !== 'LEGAL_AUDIT' ||
    policy.rule?.mode !== 'DURATION' ||
    !Number.isSafeInteger(policy.rule.durationSeconds) ||
    policy.rule.durationSeconds <= 0 ||
    policy.usage?.productionUse !== (runtime === 'production') ||
    !Number.isFinite(effectiveFrom) ||
    (!Number.isFinite(effectiveTo) && effectiveTo !== Number.POSITIVE_INFINITY) ||
    now.getTime() < effectiveFrom ||
    now.getTime() > effectiveTo ||
    typeof policy.policyVersion !== 'string' ||
    policy.policyVersion.length < 1 ||
    typeof policy.sourceAuthority !== 'string' ||
    policy.sourceAuthority.trim().length < 1
  ) {
    throw new Error('REGISTRATION_POLICY_NOT_ADMISSIBLE')
  }
  return {
    policyVersion: policy.policyVersion,
    retentionDurationSeconds: policy.rule.durationSeconds,
    sourceAuthority: policy.sourceAuthority,
  }
}

function validateRegistrationBody(value: unknown): RegistrationRequest | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['identityType', 'identity', 'credential', 'username', 'consent'])) return null
  const usernameCandidate = typeof value.username === 'string'
    ? normalizeUsernameCandidate(value.username)
    : null
  if (
    value.identityType !== 'email' ||
    typeof value.identity !== 'string' ||
    value.identity.trim().length < 3 ||
    value.identity.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.identity.trim()) ||
    typeof value.credential !== 'string' ||
    Array.from(value.credential).length < 15 ||
    Array.from(value.credential).length > 128 ||
    !usernameCandidate ||
    isReservedUsername(usernameCandidate.normalized) ||
    !isRecord(value.consent) ||
    !hasOnlyKeys(value.consent, ['purpose', 'policyVersion']) ||
    value.consent.purpose !== 'ACCOUNT_REGISTRATION' ||
    typeof value.consent.policyVersion !== 'string' ||
    value.consent.policyVersion.length < 1 ||
    value.consent.policyVersion.length > 128
  ) return null
  return {
    identityType: 'email',
    identity: value.identity.trim().toLowerCase(),
    credential: value.credential,
    username: usernameCandidate.normalized,
    consent: { purpose: 'ACCOUNT_REGISTRATION', policyVersion: value.consent.policyVersion },
  }
}

function logRegistrationStage(stage: string, state: 'started' | 'completed'): void {
  console.info(JSON.stringify({ event: 'auth.registration.stage', stage, state }))
}

function logRegistrationFailure(stage: string, code: string): void {
  // Only stable internal reason codes are emitted. Never log request bodies,
  // credentials, email addresses, CAPTCHA tokens, client IPs, or idempotency keys.
  // Keep this event schema allowlisted; do not spread error objects or request metadata.
  console.error(JSON.stringify({
    event: 'auth.registration.failure',
    stage,
    code,
  }))
}

function mapError(error: unknown): Response {
  if (error instanceof RegistrationAbuseGuardError) {
    logRegistrationFailure('abuse_guard', error.decision.reasonCodes.join(',') || 'REGISTRATION_RISK_DENIED')
  } else if (error instanceof RegistrationPrepareError) {
    logRegistrationFailure('identity_prepare', error.diagnosticCode ?? error.code)
  } else if (error instanceof RegistrationOperationStoreError) {
    logRegistrationFailure('operation_store', error.diagnosticCode ?? error.code)
  } else if (error instanceof RegistrationConsentStoreError) {
    logRegistrationFailure('consent_store', error.code)
  } else {
    logRegistrationFailure('registration_operation', 'UNCLASSIFIED_FAILURE')
  }
  if (error instanceof RegistrationAbuseGuardError) {
    if (error.reason === 'limited') {
      const retryAfter = error.decision.reasonCodes.includes('GLOBAL_REGISTRATION_BUDGET_EXCEEDED') ? '90' : '60'
      return json({ error: { code: 'RATE_LIMITED', message: 'registration temporarily limited' } }, 429, { 'retry-after': retryAfter })
    }
    if (error.reason === 'challenge') return json({ error: { code: 'CHALLENGE_REQUIRED', message: 'registration verification required' } }, 403)
    // Non-retryable risk outcomes retain the 90-second reservation lease. Tell
    // callers when the same idempotency operation can be attempted again.
    return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration protection temporarily unavailable' } }, 503, { 'retry-after': '90' })
  }
  if (error instanceof RegistrationPrepareError) {
    const status = error.code === 'INVALID_INPUT' ? 400 : error.code === 'INVALID_ORIGIN' ? 403 : error.code === 'USERNAME_TAKEN' || error.code === 'CONFLICT' ? 409 : 503
    const responseCode = error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED'
      : error.code === 'INVALID_ORIGIN' ? 'INVALID_ORIGIN'
        : error.code === 'USERNAME_TAKEN' ? 'USERNAME_TAKEN'
          : error.code === 'CONFLICT' ? 'REGISTRATION_UNAVAILABLE' : 'SERVICE_UNAVAILABLE'
    return json({ error: { code: responseCode, message: 'registration operation unavailable' } }, status)
  }
  if (error instanceof RegistrationOperationStoreError) {
    const status = error.code === 'INVALID_INPUT' ? 400 : error.code === 'FENCED' ? 409 : 503
    return json({ error: { code: error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED' : error.code === 'FENCED' ? 'REGISTRATION_OPERATION_CONFLICT' : 'SERVICE_UNAVAILABLE', message: 'registration operation unavailable' } }, status)
  }
  if (error instanceof RegistrationConsentStoreError) {
    const status = error.code === 'INVALID_INPUT' ? 400 : error.code === 'CONFLICT' ? 409 : 503
    return json({ error: { code: error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED' : error.code === 'CONFLICT' ? 'CONSENT_CONFLICT' : 'SERVICE_UNAVAILABLE', message: 'registration operation unavailable' } }, status)
  }
  return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration operation unavailable' } }, 503)
}

export async function handleRegistrationOperationRequest(
  request: Request,
  env: IdentityProviderEnv,
  runtime: RegistrationOperationRouteRuntime,
  authHandler: AuthHandler,
): Promise<Response> {
  const url = new URL(request.url)
  const internalCaller =
    url.hostname === 'luckread-w02.internal' &&
    request.headers.get('X-LuckRead-Caller') === 'W01' &&
    request.headers.get('X-LuckRead-Transport-Version') === '1.0'
  const publicCaller =
    url.hostname === 'sso.luckread.com' &&
    url.pathname === '/v1/auth/register'
  if (request.method !== 'POST' || (!internalCaller && !publicCaller)) {
    return json({ error: { code: 'FORBIDDEN', message: 'authorized W02 registration ingress required' } }, 403)
  }

  const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!/^[\x21-\x7e]{1,255}$/.test(idempotencyKey)) {
    return json({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'valid Idempotency-Key is required' } }, 400)
  }

  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    return json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'application/json is required' } }, 415)
  }

  let rawBody: unknown
  logRegistrationStage('read_request_body', 'started')
  try {
    rawBody = await readBoundedJson(request)
    logRegistrationStage('read_request_body', 'completed')
  } catch (error) {
    if (error instanceof RegistrationBodyTooLargeError) {
      return json({ error: { code: 'REQUEST_TOO_LARGE', message: 'registration request is too large' } }, 413)
    }
    return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration request' } }, 400)
  }
  const body = validateRegistrationBody(rawBody)
  if (!body) return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration request' } }, 400)

  const now = new Date()
  let policy: ReturnType<typeof resolvePolicy>
  try {
    policy = resolvePolicy(env, now)
  } catch {
    logRegistrationFailure('policy', 'REGISTRATION_POLICY_UNAVAILABLE')
    return json({ error: { code: 'REGISTRATION_POLICY_UNAVAILABLE', message: 'registration policy unavailable' } }, 503)
  }
  if (body.consent.policyVersion !== policy.policyVersion) {
    return json({ error: { code: 'CONSENT_POLICY_VERSION_INVALID', message: 'consent policy version is not current' } }, 422)
  }

  const fingerprintKey = env.REGISTRATION_FINGERPRINT_KEY_K1
  if (typeof fingerprintKey !== 'string' || new TextEncoder().encode(fingerprintKey).byteLength < 32) {
    logRegistrationFailure('fingerprint_key', 'REGISTRATION_FINGERPRINT_UNAVAILABLE')
    return json({ error: { code: 'REGISTRATION_FINGERPRINT_UNAVAILABLE', message: 'registration service unavailable' } }, 503)
  }

  // Apply cheap opaque edge budgets before writing an operation row. Challenge
  // outcomes are persisted later under the acquired operation's fencing lease.
  logRegistrationStage('edge_abuse_budget', 'started')
  try {
    await enforceRegistrationAbuseBudget(request, env, body.identity)
    logRegistrationStage('edge_abuse_budget', 'completed')
  } catch (error) {
    return mapError(error)
  }

  let fingerprint: string
  logRegistrationStage('payload_fingerprint', 'started')
  try {
    fingerprint = (await createRegistrationPayloadFingerprints(body, fingerprintKey)).current
    logRegistrationStage('payload_fingerprint', 'completed')
  } catch {
    logRegistrationFailure('fingerprint_compute', 'REGISTRATION_FINGERPRINT_UNAVAILABLE')
    return json({ error: { code: 'REGISTRATION_FINGERPRINT_UNAVAILABLE', message: 'registration service unavailable' } }, 503)
  }

  logRegistrationStage('durable_operation', 'started')
  try {
    const result = await executeRegistrationOperation({
      store: runtime.registrationOperationStore,
      reservation: {
        scope: 'ACCOUNT_REGISTRATION',
        endpoint: 'authRegister',
        idempotencyKey,
        requestFingerprint: fingerprint,
        leaseSeconds: 90,
        retentionHours: 24,
      },
      evaluateRisk: async () => {
        const challengeDecision = await verifyRegistrationChallenge(request, env, body.identity)
        try {
          const allowed = await consumeGlobalRegistrationBudget(runtime.pool, env)
          if (!allowed) {
            throw new RegistrationAbuseGuardError('limited', {
              decisionId: crypto.randomUUID(),
              policyVersion: env.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION ?? 'registration-global-budget-policy-unavailable.v1',
              outcome: 'DENY',
              reasonCodes: ['GLOBAL_REGISTRATION_BUDGET_EXCEEDED'],
              expiresInSeconds: 900,
            })
          }
          return challengeDecision
        } catch (error) {
          if (error instanceof RegistrationAbuseGuardError) throw error
          throw new RegistrationAbuseGuardError('unavailable', {
            decisionId: crypto.randomUUID(),
            policyVersion: env.REGISTRATION_GLOBAL_BUDGET_POLICY_VERSION ?? 'registration-global-budget-policy-unavailable.v1',
            outcome: 'INDETERMINATE',
            reasonCodes: ['GLOBAL_REGISTRATION_BUDGET_UNAVAILABLE'],
            expiresInSeconds: 900,
          })
        }
      },
      prepareIdentity: async () => {
        const identity = await prepareRegistrationIdentity({
          request,
          body: { email: body.identity, username: body.username, password: body.credential },
          authHandler: createRegistrationAuthHandler({
            authHandler,
            store: runtime.registrationRollbackStore,
          }),
          store: runtime.registrationRollbackStore,
        })
        // This is deliberately outside Better Auth's post-commit hook: it
        // revalidates the deterministic L1 assignment after both new-user
        // creation and a credential-proven recovery of an existing pending ID.
        await ensureBaseUserRolePostgres(runtime.pool, identity.userId)
        return {
          userId: identity.userId,
          accountState: identity.accountState,
        }
      },
      // Reuse the durable operation UUID so a fenced recovery retries the same consent row.
      commitConsent: async ({ userId, operationId, createdAt }) => {
        const createdAtMs = Date.parse(createdAt)
        if (!Number.isFinite(createdAtMs)) throw new RegistrationConsentStoreError('INVALID_INPUT', 'registration operation timestamp invalid')
        const retentionUntil = new Date(createdAtMs + policy.retentionDurationSeconds * 1000).toISOString()
        await runtime.registrationConsentWriter.commit({
          consentRecordId: operationId,
          userId,
          policyVersion: policy.policyVersion,
          retentionUntil,
          sourceAuthority: policy.sourceAuthority,
        })
      },
    })

    logRegistrationStage('durable_operation', 'completed')
    if (result.kind === 'COMPLETED' || result.kind === 'REPLAY') {
      return json(result.body, result.status)
    }
    if (result.kind === 'IN_PROGRESS') {
      return json({ error: { code: 'REGISTRATION_IN_PROGRESS', message: 'registration request is already in progress' } }, 409, { 'retry-after': '1' })
    }
    if (result.kind === 'KEY_CONFLICT') {
      return json({ error: { code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT', message: 'Idempotency-Key cannot be reused with different input' } }, 422)
    }
    return json({ error: { code: 'IDEMPOTENCY_KEY_EXPIRED', message: 'Idempotency-Key has expired and cannot be reused' } }, 409)
  } catch (error) {
    return mapError(error)
  }
}
