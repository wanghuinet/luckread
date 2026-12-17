import { getCloudflareContext } from '@opennextjs/cloudflare'
import { getPayload } from 'payload'

import config from '@payload-config'
import priv004DevPolicy from '../../../../../../artifacts/mapping-0/priv004-approved-policy-instance-2026-09-27.json'
import priv004ProdPolicy from '../../../../../../artifacts/mapping-0/priv004-production-policy-instance-2026-09-27.json'
import { enforceAuthRateLimit, TrafficLimitError, rateLimitResponse } from '../../../auth/traffic-limit.js'
import {
  getW01RegistrationPersistenceStore,
  RegistrationCommitOutcomeUnknownError,
  RegistrationLeaseLostError,
  type RegistrationLease,
} from '../../../auth/registration-persistence.js'
import {
  prepareRegistrationIdentity,
  recoverExistingRegistrationIdentity,
  W02AuthClientError,
} from '../../../auth/w02-session-client.js'
import type { User as PayloadUser } from '../../../payload-types'
import { countPasswordCodePoints } from '../../../auth/password-policy.js'
import { createRegistrationPayloadFingerprints, matchesRegistrationPayloadHash } from '../../../auth/registration-fingerprint.js'

const ACCOUNT_STATE = 'PENDING_VERIFICATION'
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000

const SCOPE = 'ACCOUNT_REGISTRATION'
const ENDPOINT = 'authRegister'

type ExistingEnvelope = {
  id: string
  payloadHash: string
  state: 'IN_PROGRESS' | 'COMPLETED' | 'FAILED'
  committedResponse?: string | null
  expiresAt: string
  leaseExpiresAt: string | null
  fencingGeneration: number
  consentRecordId: string | null
  createdAt: string
}

type AuthRegisterRequest = {
  identityType?: unknown
  identity?: unknown
  credential?: unknown
  username?: unknown
  consent?: unknown
}

type RegistrationResponse = {
  userId: string
  accountState: typeof ACCOUNT_STATE
}


const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })

const errorResponse = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  json(
    {
      error: { code, message, details: {} },
      requestId: `req_${crypto.randomUUID()}`,
    },
    status,
    headers,
  )

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, nested]) => [key, canonicalize(nested)]),
    )
  }
  return value
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const isExpired = (expiresAt: string, now: Date) => {
  const value = Date.parse(expiresAt)
  return !Number.isFinite(value) || value <= now.getTime()
}

const parseReplay = (value: ExistingEnvelope['committedResponse']): RegistrationResponse | null => {
  if (!value) return null

  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      return null
    }
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof (parsed as { userId?: unknown }).userId !== 'string' ||
    (parsed as { accountState?: unknown }).accountState !== ACCOUNT_STATE
  ) {
    return null
  }

  return {
    userId: (parsed as { userId: string }).userId,
    accountState: ACCOUNT_STATE,
  }
}

const isUniqueConstraintError = (error: unknown) => {
  const value = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : {}
  if (value.code === '23505') return true
  const message = typeof value.message === 'string' ? value.message : String(error)
  return /unique constraint|unique constraint failed|duplicate/i.test(message)
}

const validatePolicy = (now: Date) => {
  const runtimeEnvironment = process.env.CLOUDFLARE_ENV ?? (process.env.NODE_ENV === 'production' ? 'production' : 'development')
  const priv004Policy = runtimeEnvironment.toLowerCase() === 'production' ? priv004ProdPolicy : priv004DevPolicy
  if (
    priv004Policy.status !== 'APPROVED' ||
    (runtimeEnvironment.toLowerCase() === 'production'
      ? priv004Policy.environment !== 'PRODUCTION' || priv004Policy.usage.productionUse !== true
      : priv004Policy.environment !== 'DEVELOPMENT' || priv004Policy.usage.productionUse !== false) ||
    priv004Policy.rule.mode !== 'DURATION' ||
    !Number.isSafeInteger(priv004Policy.rule.durationSeconds) ||
    priv004Policy.rule.durationSeconds <= 0 ||
    priv004Policy.scope.operationId !== ENDPOINT ||
    priv004Policy.scope.purpose !== SCOPE
  ) throw new Error('PRIV004_POLICY_NOT_ADMISSIBLE')

  const effectiveFrom = Date.parse(priv004Policy.effectiveFrom)
  const effectiveTo = priv004Policy.effectiveTo === null ? Number.POSITIVE_INFINITY : Date.parse(priv004Policy.effectiveTo)
  if (!Number.isFinite(effectiveFrom) || (!Number.isFinite(effectiveTo) && effectiveTo !== Number.POSITIVE_INFINITY) || now.getTime() < effectiveFrom || now.getTime() > effectiveTo) {
    throw new Error('PRIV004_POLICY_OUTSIDE_WINDOW')
  }

  return {
    policyVersion: priv004Policy.policyVersion,
    retentionClass: 'LEGAL_AUDIT' as const,
    retentionUntil: new Date(now.getTime() + priv004Policy.rule.durationSeconds * 1000).toISOString(),
    retentionDurationSeconds: priv004Policy.rule.durationSeconds,
    sourceAuthority: priv004Policy.sourceAuthority,
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const clientIp = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    await enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER', ['ip:' + clientIp])
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

const idempotencyKey = request.headers.get('Idempotency-Key')?.trim() ?? ''
  if (!idempotencyKey) return errorResponse(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required')
  if (idempotencyKey.length > 255) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid Idempotency-Key header')
  let body: unknown
  try { body = await request.json() } catch { return errorResponse(422, 'VALIDATION_FAILED', 'Invalid request body') }
  if (!isRecord(body) || !isRecord(body.consent)) return errorResponse(422, 'VALIDATION_FAILED', 'Invalid registration request')

  const identityType = body.identityType
  const identity = body.identity
  const credential = body.credential
  const username = body.username
  const consent = body.consent
  if (identityType !== 'email') {
    return errorResponse(422, 'IDENTITY_TYPE_UNSUPPORTED', '目前仅支持使用邮箱注册。')
  }
  if (typeof identity !== 'string' || identity.trim().length === 0) {
    return errorResponse(422, 'EMAIL_REQUIRED', '请输入邮箱地址。')
  }
  if (
    identity.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.trim())
  ) {
    return errorResponse(422, 'EMAIL_INVALID', '邮箱格式不正确，请检查后重试。')
  }
  if (typeof credential !== 'string' || credential.length === 0) {
    return errorResponse(422, 'PASSWORD_REQUIRED', '请输入登录密码。')
  }
  const credentialLength = countPasswordCodePoints(credential)
  if (credentialLength < 15 || credentialLength > 128) {
    return errorResponse(422, 'PASSWORD_LENGTH_INVALID', '密码长度必须为 15–128 个字符。')
  }
  if (typeof username !== 'string' || username.trim().length === 0) {
    return errorResponse(422, 'USERNAME_REQUIRED', '请输入用户名。')
  }
  if (!/^[A-Za-z0-9]{6,32}$/.test(username.trim())) {
    return errorResponse(422, 'USERNAME_INVALID', '用户名需为 6–32 位英文字母或数字，不能包含空格或特殊字符。')
  }
  if (
    consent.purpose !== SCOPE ||
    typeof consent.policyVersion !== 'string' || consent.policyVersion.length === 0 ||
    Object.keys(consent).some((key) => !['purpose', 'policyVersion'].includes(key))
  ) return errorResponse(422, 'CONSENT_INVALID', '请确认已同意当前用户协议和隐私政策后再注册。')

  const now = new Date()
  let policy: ReturnType<typeof validatePolicy>
  try { policy = validatePolicy(now) } catch { return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration policy is unavailable') }
  if (consent.policyVersion !== policy.policyVersion) return errorResponse(422, 'VALIDATION_FAILED', 'Consent policyVersion is not admitted for registration')

  const normalized = {
    identityType: 'email',
    identity: identity.trim().toLowerCase(),
    credential,
    username: username.trim(),
    consent: { purpose: SCOPE, policyVersion: consent.policyVersion },
  }
  let env: CloudflareEnv
  try {
    const cloudflareContext = await getCloudflareContext({ async: true })
    env = cloudflareContext.env as CloudflareEnv
  } catch {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
  const fingerprintKey = env.REGISTRATION_FINGERPRINT_KEY_K1
  if (typeof fingerprintKey !== 'string' || new TextEncoder().encode(fingerprintKey).byteLength < 32) {
    console.error(JSON.stringify({
      event: 'auth.register.fingerprint_unavailable',
      diagnosticCode: 'AUTH001_FINGERPRINT_KEY_UNAVAILABLE',
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
  let payloadFingerprints: Awaited<ReturnType<typeof createRegistrationPayloadFingerprints>>
  try {
    payloadFingerprints = await createRegistrationPayloadFingerprints(normalized, fingerprintKey)
  } catch {
    console.error(JSON.stringify({
      event: 'auth.register.fingerprint_unavailable',
      diagnosticCode: 'AUTH001_FINGERPRINT_COMPUTATION_FAILED',
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
  const payloadHash = payloadFingerprints.current
  const responseDigest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(canonicalize({
      schema: 'AUTH-001.response-digest.v1',
      operationId: 'authRegister',
      endpoint: '/auth/register',
      idempotencyKey,
      payloadHash,
      status: 201,
      accountState: ACCOUNT_STATE,
    }))),
  ).then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  let persistence: ReturnType<typeof getW01RegistrationPersistenceStore>
  try {
    persistence = getW01RegistrationPersistenceStore(
      env as unknown as Parameters<typeof getW01RegistrationPersistenceStore>[0],
    )
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.register.persistence_unavailable',
      diagnosticCode: 'AUTH001_PERSISTENCE_UNAVAILABLE',
      databaseDriver: (env as unknown as { PAYLOAD_DATABASE_DRIVER?: string }).PAYLOAD_DATABASE_DRIVER ?? 'd1',
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  let existing: Awaited<ReturnType<typeof persistence.getExistingEnvelope>>
  try {
    existing = await persistence.getExistingEnvelope(idempotencyKey)
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.register.envelope_read_failure',
      diagnosticCode: 'AUTH001_ENVELOPE_READ_FAILURE',
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
  // Execution lease expiry, not the 24-hour idempotency retention deadline,
  // decides whether an IN_PROGRESS registration may be atomically recovered.
  if (existing?.state === 'IN_PROGRESS') {
    if (!matchesRegistrationPayloadHash(existing.payloadHash, payloadFingerprints)) {
      return errorResponse(422, 'IDEMPOTENCY_KEY_REUSE_CONFLICT', 'Idempotency key cannot be reused with different input')
    }
    if (!existing.leaseExpiresAt || !existing.consentRecordId || !existing.createdAt) {
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration recovery metadata is unavailable', { 'retry-after': '30' })
    }
    // The database clock and conditional UPDATE are authoritative for claim;
    // the Worker clock is deliberately not used to decide lease expiry.
    let recoveryLease: RegistrationLease | null = null
    try {
      recoveryLease = await persistence.claimRecoveryLease(existing.id)
      if (!recoveryLease) {
        return errorResponse(409, 'IDEMPOTENCY_IN_PROGRESS', 'A registration recovery is already in progress', { 'retry-after': '1' })
      }

      const identityProof = await recoverExistingRegistrationIdentity(request, {
        email: normalized.identity,
        username: normalized.username,
        password: normalized.credential,
      })
      if (identityProof.accountState !== ACCOUNT_STATE) {
        throw new W02AuthClientError(409, 'registration identity is not pending verification')
      }

      const refreshedBeforeProjection = await persistence.renewReservationLease(existing.id, recoveryLease)
      if (!refreshedBeforeProjection) throw new RegistrationLeaseLostError()
      recoveryLease = refreshedBeforeProjection

      const recoveryPayload = await getPayload({ config })
      const existingProfiles = await recoveryPayload.find({
        collection: 'users',
        where: { identityId: { equals: identityProof.userId } },
        limit: 2,
        depth: 0,
        overrideAccess: true,
        req: request,
      })

      if (existingProfiles.docs.length > 1) {
        throw new Error('AUTH001_RECOVERY_PROFILE_DUPLICATE')
      }
      if (existingProfiles.docs.length === 1) {
        const candidate = existingProfiles.docs[0]
        if (
          candidate.identityId !== identityProof.userId ||
          candidate.email?.trim().toLowerCase() !== normalized.identity ||
          candidate.username?.trim() !== normalized.username
        ) {
          throw new Error('AUTH001_RECOVERY_PROFILE_CONFLICT')
        }
      } else {
        try {
          await recoveryPayload.create({
            collection: 'users',
            data: {
              identityId: identityProof.userId,
              email: normalized.identity,
              username: normalized.username,
            },
            overrideAccess: true,
            disableTransaction: true,
            req: request,
          })
        } catch (createError) {
          // A competing old owner may have won the unique identity projection.
          // Re-read and reuse only the exact matching profile; never delete it.
          const winner = await recoveryPayload.find({
            collection: 'users',
            where: { identityId: { equals: identityProof.userId } },
            limit: 2,
            depth: 0,
            overrideAccess: true,
            req: request,
          })
          if (winner.docs.length !== 1) throw createError
          const candidate = winner.docs[0]
          if (
            candidate.identityId !== identityProof.userId ||
            candidate.email?.trim().toLowerCase() !== normalized.identity ||
            candidate.username?.trim() !== normalized.username
          ) throw new Error('AUTH001_RECOVERY_PROFILE_CONFLICT')
        }
      }

      const refreshedBeforeCommit = await persistence.renewReservationLease(existing.id, recoveryLease)
      if (!refreshedBeforeCommit) throw new RegistrationLeaseLostError()
      recoveryLease = refreshedBeforeCommit

      const originalRetentionUntil = new Date(
        Date.parse(existing.createdAt) + policy.retentionDurationSeconds * 1000,
      ).toISOString()
      const committedResponse = await persistence.completeRegistration({
        reservationId: existing.id,
        consentRecordId: existing.consentRecordId,
        userId: identityProof.userId,
        policyVersion: policy.policyVersion,
        retentionUntil: originalRetentionUntil,
        sourceAuthority: policy.sourceAuthority,
        committedResponse: JSON.stringify({ userId: identityProof.userId, accountState: ACCOUNT_STATE }),
        now: new Date().toISOString(),
        lease: recoveryLease,
      })
      const replay = parseReplay(committedResponse)
      if (!replay) throw new Error('AUTH001_COMMITTED_RESPONSE_INVALID')
      return json({ ...replay, requestId: `req_${crypto.randomUUID()}` }, 201)
    } catch (error) {
      if (error instanceof RegistrationCommitOutcomeUnknownError) {
        console.error(JSON.stringify({
          event: 'auth.register.recovery_commit_outcome_unknown',
          diagnosticCode: 'AUTH001_COMMIT_OUTCOME_UNKNOWN',
          cfRay: request.headers.get('cf-ray') ?? null,
        }))
        return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration result is being reconciled. Retry with the same Idempotency-Key.', { 'retry-after': '2' })
      }
      if (recoveryLease && !(error instanceof RegistrationLeaseLostError)) {
        try { await persistence.releaseReservation(existing.id, recoveryLease) } catch {}
      }
      console.error(JSON.stringify({
        event: 'auth.register.stale_reservation_recovery_failure',
        diagnosticCode: 'AUTH001_STALE_RESERVATION_RECOVERY_REQUIRED',
        errorName: error instanceof Error ? error.name : typeof error,
        cfRay: request.headers.get('cf-ray') ?? null,
      }))
      if (error instanceof W02AuthClientError && error.status === 409) {
        return errorResponse(409, 'REGISTRATION_RECOVERY_UNAVAILABLE', 'Registration recovery could not verify the pending identity')
      }
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration is awaiting safe recovery. Retry later with the same Idempotency-Key.', { 'retry-after': '30' })
    }
  }

  if (existing && !isExpired(existing.expiresAt, now)) {
    if (!matchesRegistrationPayloadHash(existing.payloadHash, payloadFingerprints)) return errorResponse(422, 'IDEMPOTENCY_KEY_REUSE_CONFLICT', 'Idempotency key cannot be reused with different input')
    if (existing.state === 'COMPLETED') {
      const replay = parseReplay(existing.committedResponse)
      return replay
        ? json({ ...replay, requestId: `req_${crypto.randomUUID()}` }, 201)
        : errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration replay record is unavailable')
    }
    return errorResponse(409, 'CONFLICT', 'The prior registration attempt is not replayable')
  }

  const reservationId = crypto.randomUUID()
  const consentRecordId = crypto.randomUUID()
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS).toISOString()
  let reservationLease: RegistrationLease | null = null
  try {
    reservationLease = await persistence.reserveEnvelope({
      reservationId,
      idempotencyKey,
      payloadHash,
      responseDigest,
      consentRecordId,
      expiresAt,
      now: now.toISOString(),
      existing,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isUniqueConstraintError(error) && /auth_registration_envelopes|active_key/i.test(message)) {
      let current: Awaited<ReturnType<typeof persistence.getExistingEnvelope>>
      try {
        current = await persistence.getExistingEnvelope(idempotencyKey)
      } catch (readError) {
        console.error(JSON.stringify({
          event: 'auth.register.envelope_conflict_reread_failure',
          diagnosticCode: 'AUTH001_ENVELOPE_REREAD_FAILURE',
          errorName: readError instanceof Error ? readError.name : typeof readError,
        }))
        return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
      }
      if (current && !matchesRegistrationPayloadHash(current.payloadHash, payloadFingerprints)) {
        return errorResponse(422, 'IDEMPOTENCY_KEY_REUSE_CONFLICT', 'Idempotency key cannot be reused with different input')
      }
      if (current?.state === 'IN_PROGRESS') {
        return errorResponse(409, 'IDEMPOTENCY_IN_PROGRESS', 'A registration with this Idempotency-Key is already in progress', { 'retry-after': '1' })
      }
      if (current?.state === 'COMPLETED') {
        const replay = parseReplay(current.committedResponse)
        return replay
          ? json({ ...replay, requestId: `req_${crypto.randomUUID()}` }, 201)
          : errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration replay record is unavailable')
      }
      return errorResponse(409, 'CONFLICT', 'The prior registration attempt is not replayable')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  const releaseReservation = async (): Promise<void> => {
    if (!reservationLease) return
    try {
      await persistence.releaseReservation(reservationId, reservationLease)
    } catch (error) {
      console.error(JSON.stringify({
        event: 'auth.register.reservation_release_failure',
        diagnosticCode: 'AUTH001_RESERVATION_RELEASE_FAILURE',
        errorName: error instanceof Error ? error.name : typeof error,
      }))
    }
  }

  let payload: Awaited<ReturnType<typeof getPayload>> | null = null
  let profileProjectionId: string | number | null = null

  let identityPreparation: Awaited<ReturnType<typeof prepareRegistrationIdentity>>
  try {
    identityPreparation = await prepareRegistrationIdentity(request, {
      email: normalized.identity,
      username: normalized.username,
      password: normalized.credential,
    })
  } catch (error) {
    await releaseReservation()
    console.error(JSON.stringify({
      event: 'auth.register.identity_preparation_failure',
      diagnosticCode: 'AUTH001_IDENTITY_PREPARATION_FAILURE',
      cfRay: request.headers.get('cf-ray') ?? null,
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    if (error instanceof W02AuthClientError && error.status === 403) {
      return errorResponse(403, 'INVALID_ORIGIN', '当前访问来源未获授权')
    }
    if (error instanceof W02AuthClientError && error.status === 409) {
      return errorResponse(409, 'EMAIL_ALREADY_REGISTERED', '该邮箱可能已注册，请尝试登录或使用“忘记密码”找回账号。')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  const userId = identityPreparation.userId
  if (identityPreparation.accountState !== ACCOUNT_STATE) {
    await releaseReservation()
    return errorResponse(409, 'REGISTRATION_UNAVAILABLE', 'Registration could not be completed')
  }
  if (identityPreparation.resumed) {
    console.info(JSON.stringify({
      event: 'auth.register.pending_identity_resumed',
      diagnosticCode: 'AUTH001_PENDING_IDENTITY_RESUMED',
      cfRay: request.headers.get('cf-ray') ?? null,
    }))
  }

  // The Payload profile is a projection of the W02 identity. Any failure
  // after this insert removes only the W01 projection; W02 keeps a pending
  // identity that a credential-proven retry can safely reuse.
  const rollbackPayloadProfile = async (): Promise<void> => {
    const payloadClient = payload ?? await getPayload({ config })
    // Roll back only the exact document created by this request. Never
    // discover a profile by identityId and delete a competing projection.
    const targetId = profileProjectionId
    if (targetId !== null) {
      await payloadClient.delete({
        collection: 'users',
        id: targetId,
        overrideAccess: true,
        disableTransaction: true,
        req: request,
      })
      profileProjectionId = null
    }
  }

  try {
    if (!reservationLease) throw new RegistrationLeaseLostError()
    const renewedLease = await persistence.renewReservationLease(reservationId, reservationLease)
    if (!renewedLease) throw new RegistrationLeaseLostError()
    reservationLease = renewedLease
    payload = await getPayload({ config })
    const existingIdentityProfile = await payload.find({
      collection: 'users',
      where: { identityId: { equals: userId } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
      req: request,
    })
    if (existingIdentityProfile.docs.length > 1) {
      throw new Error('AUTH001_PROFILE_PROJECTION_DUPLICATE')
    }
    if (existingIdentityProfile.docs.length === 1) {
      const existingProfile = existingIdentityProfile.docs[0]
      if (
        existingProfile.identityId !== userId ||
        existingProfile.email?.trim().toLowerCase() !== normalized.identity ||
        existingProfile.username?.trim() !== normalized.username
      ) {
        throw new Error('AUTH001_PROFILE_PROJECTION_CONFLICT')
      }
      // Reuse the exact existing projection after a prior interrupted attempt.
      // profileProjectionId remains null, so failure cleanup cannot delete it.
    } else {
      // Import the generated collection type directly so Next's isolated route
      // type-checker includes Payload's module augmentation for auth fields.
      const existingUsername = await payload.find({
        collection: 'users',
        where: { username: { equals: normalized.username } },
        limit: 2,
        depth: 0,
        overrideAccess: true,
        req: request,
      })
      if (existingUsername.docs.length > 0) {
        throw new Error('AUTH001_USERNAME_TAKEN')
      }

      const profileData: Pick<PayloadUser, 'identityId' | 'username'> & { email: string } = {
        identityId: userId,
        email: normalized.identity,
        username: normalized.username,
      }
      const createdProfile = await payload.create({
        collection: 'users',
        data: profileData,
        overrideAccess: true,
        disableTransaction: true,
        req: request,
      })
      profileProjectionId = createdProfile.id
    }
  } catch (error) {
    try {
      await rollbackPayloadProfile()
    } catch (projectionRollbackError) {
      console.error(JSON.stringify({
        event: 'auth.register.profile_projection_rollback_failure',
        diagnosticCode: 'AUTH001_PROFILE_PROJECTION_ROLLBACK_FAILURE',
        errorName: projectionRollbackError instanceof Error ? projectionRollbackError.name : typeof projectionRollbackError,
      }))
    }
    await releaseReservation()
    const safeDatabaseCause = (value: unknown): Record<string, string> | null => {
      if (!value || typeof value !== 'object') return null
      const cause = value as Record<string, unknown>
      const result: Record<string, string> = {}
      const allowedSqlStates = new Set([
        '23505', '23503', '23502', '42P01', '42703', '08006', '57014',
      ])
      if (typeof cause.code === 'string' && allowedSqlStates.has(cause.code)) {
        result.code = cause.code
      }
      for (const key of ['constraint', 'table', 'column', 'severity']) {
        const raw = cause[key]
        if (typeof raw !== 'string') continue
        const safe = raw.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 96)
        if (safe) result[key] = safe
      }
      return Object.keys(result).length ? result : null
    }
    const rootCause = error && typeof error === 'object' && 'cause' in error
      ? safeDatabaseCause((error as { cause?: unknown }).cause)
      : null
    console.error(JSON.stringify({
      event: 'auth.register.profile_projection_failure',
      diagnosticCode: 'AUTH001_PROFILE_PROJECTION_FAILURE',
      errorName: error instanceof Error ? error.name : typeof error,
      errorMessage: 'Payload user profile projection failed',
      databaseCause: rootCause,
    }))
    // The read-before-write check improves the common path; the database's
    // unique constraint remains authoritative under concurrent registrations.
    const projectionErrorMessage = error instanceof Error ? error.message : ''
    if (projectionErrorMessage === 'LUCKREAD_USERNAME_RESERVED') {
      return errorResponse(409, 'USERNAME_RESERVED', '该用户名曾被使用，不能重新分配。')
    }
    const usernameConflict = error instanceof Error && (
      error.message === 'AUTH001_USERNAME_TAKEN' ||
      (isUniqueConstraintError(error) && /username/i.test(error.message))
    )
    if (usernameConflict) {
      return errorResponse(409, 'USERNAME_TAKEN', '该用户名已被使用，请换一个用户名。')
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  const committedResponseFinal = JSON.stringify({ userId, accountState: ACCOUNT_STATE })

  try {
    if (!reservationLease) throw new RegistrationLeaseLostError()
    const renewedLease = await persistence.renewReservationLease(reservationId, reservationLease)
    if (!renewedLease) throw new RegistrationLeaseLostError()
    reservationLease = renewedLease
    const committedResponse = await persistence.completeRegistration({
      reservationId,
      consentRecordId,
      userId,
      policyVersion: policy.policyVersion,
      retentionUntil: policy.retentionUntil,
      sourceAuthority: policy.sourceAuthority,
      committedResponse: committedResponseFinal,
      now: new Date().toISOString(),
      lease: reservationLease,
    })
    if (typeof committedResponse !== 'string') {
      throw new Error('AUTH001_COMMITTED_RESPONSE_UNAVAILABLE')
    }

    const responseBody = parseReplay(committedResponse)
    if (!responseBody) {
      throw new Error('AUTH001_COMMITTED_RESPONSE_INVALID')
    }

    return json({ ...responseBody, requestId: `req_${crypto.randomUUID()}` }, 201)
  } catch (error) {
    if (error instanceof RegistrationLeaseLostError) {
      console.error(JSON.stringify({
        event: 'auth.register.lease_lost',
        diagnosticCode: 'AUTH001_REGISTRATION_LEASE_LOST',
        cfRay: request.headers.get('cf-ray') ?? null,
      }))
      // The current owner can no longer prove authority to compensate or
      // release. Preserve the projection and let the next fenced owner reconcile.
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration is awaiting safe recovery. Retry with the same Idempotency-Key.', { 'retry-after': '30' })
    }
    if (error instanceof RegistrationCommitOutcomeUnknownError) {
      console.error(JSON.stringify({
        event: 'auth.register.commit_outcome_unknown',
        diagnosticCode: 'AUTH001_COMMIT_OUTCOME_UNKNOWN',
        cfRay: request.headers.get('cf-ray') ?? null,
      }))
      // Do not delete the Payload projection or release the reservation:
      // Neon may have committed even though its acknowledgement was lost.
      return errorResponse(
        503,
        'SERVICE_UNAVAILABLE',
        'Registration result is being reconciled. Retry with the same Idempotency-Key.',
        { 'retry-after': '2' },
      )
    }

    const message = error instanceof Error ? error.message : String(error)
    if (isUniqueConstraintError(error)) {
      const failureCategory =
        /auth_registration_envelopes|active_key/i.test(message)
          ? 'IDEMPOTENCY_CONFLICT'
          : /consents/i.test(message)
            ? 'CONSENT_CONSTRAINT'
            : /users/i.test(message)
              ? 'PAYLOAD_USER_CONSTRAINT'
              : 'UNCLASSIFIED_UNIQUE_CONSTRAINT'
      console.error(JSON.stringify({
        event: 'auth.register.commit_conflict',
        diagnosticCode: 'AUTH001_COMMIT_CONFLICT',
        failureCategory,
      }))
        try {
        await rollbackPayloadProfile()
        } catch (projectionRollbackError) {
        console.error(JSON.stringify({
          event: 'auth.register.profile_projection_rollback_failure',
          diagnosticCode: 'AUTH001_PROFILE_PROJECTION_ROLLBACK_FAILURE',
          errorName: projectionRollbackError instanceof Error ? projectionRollbackError.name : typeof projectionRollbackError,
        }))
      }
      await releaseReservation()
      return errorResponse(
        /auth_registration_envelopes|active_key/i.test(message)
          ? 409
          : 422,
        /auth_registration_envelopes|active_key/i.test(message)
          ? 'IDEMPOTENCY_IN_PROGRESS'
          : 'VALIDATION_FAILED',
        /auth_registration_envelopes|active_key/i.test(message)
          ? 'A registration with this Idempotency-Key is already in progress'
          : 'Registration could not be completed',
        /auth_registration_envelopes|active_key/i.test(message)
          ? { 'retry-after': '1' }
          : {},
      )
    }

    try {
      await rollbackPayloadProfile()
    } catch (projectionRollbackError) {
      console.error(JSON.stringify({
        event: 'auth.register.profile_projection_rollback_failure',
        diagnosticCode: 'AUTH001_PROFILE_PROJECTION_ROLLBACK_FAILURE',
        errorName: projectionRollbackError instanceof Error ? projectionRollbackError.name : typeof projectionRollbackError,
      }))
    }
    await releaseReservation()

    console.error(
      JSON.stringify({
        event: 'auth.register.commit_failure',
        diagnosticCode: 'AUTH001_REGISTRATION_COMMIT_FAILURE',
        errorName: error instanceof Error ? error.name : typeof error,
      }),
    )

    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
}
