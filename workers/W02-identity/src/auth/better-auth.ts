import { getW02PostgresRuntime } from '../neon/runtime.js'
import { runPostCommitUserCreateLifecycle, type BetterAuthPostgresLifecycleAdapters } from './post-commit-user-create-lifecycle.js'
export type { BetterAuthPostgresLifecycleAdapters } from './post-commit-user-create-lifecycle.js'
import { activateEmailVerifiedAccountPostgres } from '../neon/email-verification-activation-postgres.js'
import { scheduleUnverifiedRegistrationLifecycleActionsPostgres, cancelUnverifiedRegistrationLifecycleActionsPostgres } from '../neon/unverified-registration-lifecycle-postgres.js'
import { ensureBaseUserRolePostgres } from '../neon/role-assignment-postgres.js'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { symmetricDecrypt } from 'better-auth/crypto'
import { betterAuth } from 'better-auth'
import { bearer, twoFactor } from 'better-auth/plugins'
import { username } from 'better-auth/plugins'
import { createLuckReadUsernamePlugin, LUCKREAD_DISABLED_USERNAME_ENDPOINTS } from './username-plugin.js'
import { createBetterAuthRateLimitStorage } from './better-auth-rate-limit-storage.js'
import { LUCKREAD_BETTER_AUTH_IP_ADDRESS_HEADERS, LUCKREAD_BETTER_AUTH_RATE_LIMIT_CUSTOM_RULES } from './better-auth-security-policy.js'
import { matchTotpTimeStep } from './totp-replay-guard.js'
import type { MfaFactorStateStore } from './mfa-factor-state-store.js'
import { isUnexpiredMfaChallengeRecord } from './mfa-challenge-verification.js'
import { deriveMfaAuditEventIdForIdempotencyKey } from './mfa-audit-events.js'
import { deriveAuthEmailIdempotencyKey, sendResendEmail } from './resend-email.js'
import { buildPasswordResetPageUrl } from './password-reset-link.js'
import { buildEmailVerificationCompletionUrl } from './email-verification-link.js'
import type { MfaAuditReceiptEvent } from './mfa-audit-receipts.js'
import type { MfaAuditOperationReceiptStore } from './mfa-audit-operation-receipt-store.js'
import {
  classifyMfaAuditHookOutcome,
  getMfaAuditHookState,
  isMfaAuditFailureOutcome,
  MFA_AUDIT_OBSERVED_PATHS,
  setMfaAuditHookState,
} from './mfa-audit-hooks.js'

import type { IdentityProviderEnv } from './identity-provider-contract.js'
import type { Pool } from 'pg'
import {
  clearLoginAccountSprayBudget,
  deriveLoginAccountSprayKey,
  readLoginAccountSprayState,
  recordFailedEmailPasswordLogin,
} from '../neon/login-account-spray-budget-postgres.js'
import { verifyLoginTurnstile } from './login-turnstile.js'
import { getW02RuntimeUrls } from './runtime-origins.js'

const loginSprayHookStates = new WeakMap<object, { accountKey: string }>()
function returnedErrorCode(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  // Better Auth APIError uses status/category at the top level and the
  // canonical endpoint error code in body.code. Prefer the latter.
  if (record.body && typeof record.body === 'object' && !Array.isArray(record.body)) {
    const body = record.body as Record<string, unknown>
    if (typeof body.code === 'string') return body.code
    if (body.error && typeof body.error === 'object' && !Array.isArray(body.error)) {
      const error = body.error as Record<string, unknown>
      if (typeof error.code === 'string') return error.code
    }
  }
  return typeof record.code === 'string' ? record.code : null
}
export type { RateLimitBinding } from './identity-provider-contract.js'
export type BetterAuthEnv = IdentityProviderEnv


const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

async function sendVerificationEmail(
  env: BetterAuthEnv,
  input: { user: { email: string }; url: string },
): Promise<void> {
  const completionUrl = buildEmailVerificationCompletionUrl(input.url, getW02RuntimeUrls(env))
  const safeUrl = escapeHtml(completionUrl)
  await sendResendEmail(env, {
    purpose: 'email_verification',
    to: input.user.email,
    idempotencyKey: await deriveAuthEmailIdempotencyKey('email_verification', input.user.email, input.url),
    subject: 'Verify your LuckRead email',
    text: 'Verify your LuckRead email by opening this link: ' + completionUrl,
    html: '<p>Welcome to LuckRead.</p><p>Verify your email address to activate your account:</p><p><a href="' + safeUrl + '">Verify email address</a></p>',
  })
}

async function sendPasswordResetEmail(
  env: BetterAuthEnv,
  input: { user: { email: string }; url: string },
): Promise<void> {
  // Better Auth generates an API URL for consuming the token. Public clients
  // must enter through W01's reset page and versioned confirmation endpoint.
  const resetPageUrl = buildPasswordResetPageUrl(input.url, getW02RuntimeUrls(env))
  const safeUrl = escapeHtml(resetPageUrl)
  await sendResendEmail(env, {
    purpose: 'password_reset',
    to: input.user.email,
    idempotencyKey: await deriveAuthEmailIdempotencyKey('password_reset', input.user.email, input.url),
    subject: 'Reset your LuckRead password',
    text: 'Reset your LuckRead password by opening this link: ' + resetPageUrl,
    html: '<p>We received a request to reset your password.</p><p>If you requested this, use the link below to choose a new password:</p><p><a href="' + safeUrl + '">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>',
  })
}

const sanitizeAuthDiagnostic = (value: string): string => value
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
  .replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted-url]')
  .replace(/(token|secret|password|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
  .slice(0, 240)

async function finalizeMfaAuditOperationReceiptWithRetry(
  store: MfaAuditOperationReceiptStore,
  receiptId: string,
  events: MfaAuditReceiptEvent[],
): Promise<boolean> {
  let lastError: unknown
  // A lost response after commit is safe to retry: the receipt transition
  // is idempotent and the provider adapter reads the committed state back.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await store.finalize(receiptId, events)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('MFA_AUDIT_RECEIPT_FINALIZE_FAILED')
}

async function finalizeKnownMfaRejection(
  store: MfaAuditOperationReceiptStore,
  receiptId: string,
  events: MfaAuditReceiptEvent[],
): Promise<void> {
  try {
    await finalizeMfaAuditOperationReceiptWithRetry(store, receiptId, events)
  } catch {
    throw APIError.from('INTERNAL_SERVER_ERROR', {
      code: 'MFA_AUDIT_UNAVAILABLE',
      message: 'MFA verification is temporarily unavailable',
    })
  }

  try {
    await store.reconcile()
  } catch {
    // A durable READY receipt is retried by the existing W02 scheduled publisher.
    console.error(JSON.stringify({
      event: 'auth.mfa.audit_receipt_reconcile_failed',
      code: 'MFA_AUDIT_RECEIPT_RECONCILE_FAILED',
    }))
  }
}

type BetterAuthDatabase = NonNullable<Parameters<typeof betterAuth>[0]['database']>

export type BetterAuthPersistenceProfile = 'postgres-rehearsal' | 'postgres'

export const buildLuckReadAuth = (
  env: BetterAuthEnv,
  database: BetterAuthDatabase,
  persistenceProfile: BetterAuthPersistenceProfile,
  mfaFactorStateStore?: MfaFactorStateStore,
  postgresLifecycleAdapters?: BetterAuthPostgresLifecycleAdapters,
  mfaAuditOperationReceiptStore?: MfaAuditOperationReceiptStore,
  resolveMfaSessionSubject?: (headers: Headers) => Promise<string | null>,
) => {
  const unavailablePostgresRehearsalMfaFactorStateStore: MfaFactorStateStore = {
    async isActiveSubject() {
      throw new Error('W02_MFA_FACTOR_STORE_NOT_CONFIGURED_FOR_SCHEMA_PROFILE')
    },
    async readVerificationMaterial() {
      throw new Error('W02_MFA_FACTOR_STORE_NOT_CONFIGURED_FOR_SCHEMA_PROFILE')
    },
    async consumeTotpTimeStep() {
      throw new Error('W02_MFA_FACTOR_STORE_NOT_CONFIGURED_FOR_SCHEMA_PROFILE')
    },
  }
  const effectiveMfaFactorStateStore = mfaFactorStateStore ?? unavailablePostgresRehearsalMfaFactorStateStore
  const postgresEmailVerifiedCallback = postgresLifecycleAdapters?.afterEmailVerified
  // Receipt persistence is injected by the Neon runtime; schema-only profiles omit MFA hooks.
  const effectiveMfaAuditReceiptStore = mfaAuditOperationReceiptStore
  const runtimeUrls = getW02RuntimeUrls(env)

  return betterAuth({
    ...(effectiveMfaAuditReceiptStore ? {
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email') console.info(JSON.stringify({ event: 'w02.better_auth.signup_before_hook' }))
        if (ctx.path === '/sign-in/email') {
          const body = ctx.body as { email?: unknown } | undefined
          if (typeof body?.email === 'string' && body.email.trim()) {
            const normalizedEmail = body.email.trim().toLowerCase()
            const hmacSecret = env.REGISTRATION_FINGERPRINT_KEY_K1
            if (typeof hmacSecret !== 'string' || new TextEncoder().encode(hmacSecret).byteLength < 32) {
              throw APIError.from('INTERNAL_SERVER_ERROR', {
                code: 'LOGIN_ABUSE_GUARD_UNAVAILABLE',
                message: 'Sign-in is temporarily unavailable',
              })
            }
            const accountKey = await deriveLoginAccountSprayKey(hmacSecret, normalizedEmail)
            const sprayPool = database as unknown as Pool
            let sprayState
            try {
              sprayState = await readLoginAccountSprayState(sprayPool, accountKey)
            } catch {
              throw APIError.from('INTERNAL_SERVER_ERROR', {
                code: 'LOGIN_ABUSE_GUARD_UNAVAILABLE',
                message: 'Sign-in is temporarily unavailable',
              })
            }
            if (sprayState.challengeRequired) {
              const headers = ctx.request?.headers ?? ctx.headers
              const challenge = headers instanceof Headers
                ? await verifyLoginTurnstile(headers, env)
                : { ok: false as const, reason: 'unavailable' as const }
              if (!challenge.ok) {
                if (challenge.reason === 'unavailable') {
                  throw APIError.from('INTERNAL_SERVER_ERROR', {
                    code: 'LOGIN_CHALLENGE_UNAVAILABLE',
                    message: 'Additional verification is temporarily unavailable',
                  })
                }
                throw APIError.from('FORBIDDEN', {
                  code: 'LOGIN_CHALLENGE_REQUIRED',
                  message: 'Additional verification is required',
                })
              }
            }
            loginSprayHookStates.set(ctx.context, { accountKey })
          }
          return
        }
        const isTotpVerification = ctx.path === '/two-factor/verify-totp'
        const isBackupCodeVerification = ctx.path === '/two-factor/verify-backup-code'
        const isDisable = ctx.path === '/two-factor/disable'
        const isRecoveryRotation = ctx.path === '/two-factor/generate-backup-codes'
        if (!isTotpVerification && !isBackupCodeVerification && !isDisable && !isRecoveryRotation) return

        const body = ctx.body as { code?: unknown }
        if ((isTotpVerification || isBackupCodeVerification) && typeof body.code !== 'string') return

        // Resolve subject only from the Better Auth session or, for unauthenticated
        // sign-in challenges, a signed and unexpired server-stored two_factor
        // challenge. Never accept an audit subject from the request body.
        let subjectId: string | null = null
        let sessionSubject = false
        let sessionLookupFailed = false
        const requestHeaders = ctx.request?.headers ?? ctx.headers
        if (requestHeaders) {
          try {
            if (resolveMfaSessionSubject) {
              const resolvedSubject = await resolveMfaSessionSubject(requestHeaders)
              if (typeof resolvedSubject === 'string') {
                subjectId = resolvedSubject
                sessionSubject = true
              }
            } else {
              const session = await createLuckReadAuth(env).api.getSession({
                headers: requestHeaders,
                query: {},
              }) as { user?: { id?: unknown } } | null
              if (typeof session?.user?.id === 'string') {
                subjectId = session.user.id
                sessionSubject = true
              }
            }
          } catch {
            sessionLookupFailed = true
          }
        }

        let signedChallengeSubject = false
        if (!subjectId && (isTotpVerification || isBackupCodeVerification)) {
          const challengeCookie = ctx.context.createAuthCookie('two_factor')
          const signedChallenge = await ctx.getSignedCookie(
            challengeCookie.name,
            ctx.context.secret,
          )
          if (signedChallenge) {
            const challenge = await ctx.context.internalAdapter.findVerificationValue(signedChallenge)
            if (isUnexpiredMfaChallengeRecord(challenge)) {
              subjectId = challenge.value
              signedChallengeSubject = true
            }
          }
        }
        if (!subjectId && sessionLookupFailed && (isTotpVerification || isBackupCodeVerification)) {
          // Do not silently skip replay protection when the authenticated
          // subject could not be resolved because an authority read failed.
          throw APIError.from('INTERNAL_SERVER_ERROR', {
            code: 'TOTP_REPLAY_GUARD_UNAVAILABLE',
            message: 'TOTP verification is temporarily unavailable',
          })
        }
        if (!subjectId) {
          // Every MFA mutation/challenge must have a server-derived subject. If
          // W02 cannot bind the request to a session or signed challenge, fail
          // before the plugin can consume a factor or issue a session.
          throw APIError.from('UNAUTHORIZED', {
            code: isDisable || isRecoveryRotation ? 'UNAUTHENTICATED' : 'INVALID_CODE',
            message: isDisable || isRecoveryRotation ? 'Authentication is required' : 'Invalid code',
          })
        }

        const isChallenge = signedChallengeSubject && !sessionSubject
        const mfaOperation = requestHeaders?.get('X-LuckRead-MFA-Operation')
        const suppliedReceiptId = requestHeaders?.get('X-LuckRead-MFA-Receipt-Id')
        const receiptMode = requestHeaders?.get('X-LuckRead-MFA-Receipt-Mode')
        const hasReceiptHandoffHeader = Boolean(mfaOperation || suppliedReceiptId || receiptMode)
        const isEnrollmentConfirmation = mfaOperation === 'enrollment-confirm' &&
          receiptMode === 'defer-finalization' && Boolean(suppliedReceiptId)
        if (hasReceiptHandoffHeader && (!isEnrollmentConfirmation || !isTotpVerification)) {
          throw APIError.from('FORBIDDEN', {
            code: 'MFA_AUDIT_RECEIPT_HANDOFF_INVALID',
            message: 'MFA operation could not be verified',
          })
        }

        let receiptId: string
        if (isEnrollmentConfirmation) {
          try {
            await effectiveMfaAuditReceiptStore!.assertOwner({
              receiptId: suppliedReceiptId as string,
              userId: subjectId,
              operationPath: '/two-factor/verify-totp',
              isChallenge: false,
            })
            receiptId = suppliedReceiptId as string
          } catch {
            throw APIError.from('INTERNAL_SERVER_ERROR', {
              code: 'MFA_AUDIT_UNAVAILABLE',
              message: 'MFA operations are temporarily unavailable',
            })
          }
        } else {
          try {
            // Persist the secret-free intent before Better Auth can change MFA
            // state. If this fails, the operation is not allowed to proceed.
            receiptId = await effectiveMfaAuditReceiptStore!.create({
              userId: subjectId,
              operationPath: ctx.path as
                | '/two-factor/verify-totp'
                | '/two-factor/verify-backup-code'
                | '/two-factor/disable'
                | '/two-factor/generate-backup-codes',
              isChallenge,
              correlationId: requestHeaders?.get('X-LuckRead-Correlation-Id'),
              causationId: requestHeaders?.get('X-LuckRead-Request-Id'),
            })
          } catch {
            throw APIError.from('INTERNAL_SERVER_ERROR', {
              code: 'MFA_AUDIT_UNAVAILABLE',
              message: 'MFA operations are temporarily unavailable',
            })
          }
        }

        setMfaAuditHookState(ctx.context, {
          userId: subjectId,
          isChallenge,
          receiptId,
          ...(isEnrollmentConfirmation ? { deferFinalization: true } : {}),
        })

        // Disable and recovery-code rotation require a live session. Their
        // authority is checked by Better Auth; this hook only snapshots the
        // authenticated subject before a disable trigger can revoke that session.
        if (isDisable || isRecoveryRotation) return

        // Factor completion must never activate a suspended, pending or missing
        // account. Check W02-owned account state for TOTP and recovery paths.
        const accountActive = await effectiveMfaFactorStateStore.isActiveSubject(subjectId)
        if (!accountActive) {
          if (!isEnrollmentConfirmation) {
            await finalizeKnownMfaRejection(effectiveMfaAuditReceiptStore!, receiptId,
              isChallenge ? [{
                eventType: 'auth.mfa.challenge_failed',
                result: 'failed',
                reasonCode: 'ACCOUNT_NOT_ACTIVE',
                challengeMethod: isBackupCodeVerification ? 'recovery_code' : 'totp',
              }] : [],
            )
          }
          throw APIError.from('FORBIDDEN', {
            code: 'ACCOUNT_NOT_ACTIVE',
            message: 'Account is not eligible for authentication',
          })
        }
        // Better Auth atomically validates and consumes backup codes. The
        // persisted monotonic time-step guard applies specifically to TOTP.
        if (isBackupCodeVerification) return

        const factor = await effectiveMfaFactorStateStore.readVerificationMaterial(subjectId)
        // Let the pinned plugin produce its canonical not-enabled/challenge error.
        if (!factor) return
        // The before-hook runs before Better Auth's own attempt/lockout check.
        // Never reserve a valid TOTP time-step while the factor is locked; the
        // plugin remains responsible for the canonical public lockout response.
        if (factor.lockedUntil !== null) {
          const lockedUntilMs = factor.lockedUntil instanceof Date
            ? factor.lockedUntil.getTime()
            : Date.parse(String(factor.lockedUntil))
          if (!Number.isFinite(lockedUntilMs)) {
            throw APIError.from('INTERNAL_SERVER_ERROR', {
              code: 'MFA_FACTOR_STATE_UNAVAILABLE',
              message: 'MFA verification is temporarily unavailable',
            })
          }
          if (lockedUntilMs > Date.now()) return
        }

        const secret = await symmetricDecrypt({
          key: ctx.context.secretConfig,
          data: factor.encryptedSecret,
        })
        const match = await matchTotpTimeStep(secret, body.code as string)
        // Invalid codes continue through Better Auth so its failure counters and
        // challenge lockout remain authoritative.
        if (match.kind === 'invalid') return
        if (match.kind === 'ambiguous') {
          if (!isEnrollmentConfirmation) {
            await finalizeKnownMfaRejection(effectiveMfaAuditReceiptStore!, receiptId,
              isChallenge ? [{
                eventType: 'auth.mfa.challenge_failed',
                result: 'failed',
                reasonCode: 'AMBIGUOUS_TOTP_TIME_STEP',
                challengeMethod: 'totp',
              }] : [],
            )
          }
          throw APIError.from('UNAUTHORIZED', { code: 'INVALID_CODE', message: 'Invalid code' })
        }

        const consumed = await effectiveMfaFactorStateStore.consumeTotpTimeStep(subjectId, match.timeStep)
        if (!consumed) {
          // The TOTP was valid but its monotonically increasing step was already
          // accepted. Persist the rejection before returning the auth failure.
          try {
            await effectiveMfaAuditReceiptStore!.append(receiptId, {
              eventType: 'auth.mfa.replay_rejected',
              result: 'rejected',
              reasonCode: 'TOTP_STEP_ALREADY_ACCEPTED',
              challengeMethod: 'totp',
              idempotencyKey: `mfa-operation:${receiptId}:auth.mfa.replay_rejected`,
              occurredAt: new Date().toISOString(),
            })
            // This rejection is decided inside the before hook, so finalize its
            // durable audit plan here instead of depending on an after hook that
            // may not run when the hook itself throws.
            if (!isEnrollmentConfirmation) {
              await finalizeKnownMfaRejection(effectiveMfaAuditReceiptStore!, receiptId, [])
            }
          } catch {
            throw APIError.from('INTERNAL_SERVER_ERROR', {
              code: 'MFA_AUDIT_UNAVAILABLE',
              message: 'TOTP verification is temporarily unavailable',
            })
          }
          throw APIError.from('UNAUTHORIZED', { code: 'INVALID_CODE', message: 'Invalid code' })
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email') console.info(JSON.stringify({ event: 'w02.better_auth.signup_after_hook' }))
        if (ctx.path === '/sign-in/email') {
          const state = loginSprayHookStates.get(ctx.context)
          if (!state) return
          const returned = ctx.context.returned
          const code = returnedErrorCode(returned)
          const failedCredentialAttempt = code === 'INVALID_EMAIL_OR_PASSWORD'
          try {
            if (failedCredentialAttempt) {
              await recordFailedEmailPasswordLogin(database as unknown as Pool, state.accountKey)
            } else if (!isMfaAuditFailureOutcome(returned)) {
              await clearLoginAccountSprayBudget(database as unknown as Pool, state.accountKey)
            }
          } catch {
            console.error(JSON.stringify({
              event: 'auth.login_account_spray.persistence_failed',
              code: 'LOGIN_ACCOUNT_SPRAY_PERSISTENCE_FAILED',
            }))
            // Do not return an ordinary credential-failure response when its
            // durable abuse counter could not be committed. The next request
            // also fails closed if the Neon state read is unavailable.
            if (failedCredentialAttempt) {
              throw APIError.from('INTERNAL_SERVER_ERROR', {
                code: 'LOGIN_ABUSE_GUARD_UNAVAILABLE',
                message: 'Sign-in is temporarily unavailable',
              })
            }
          } finally {
            loginSprayHookStates.delete(ctx.context)
          }
          return
        }
        if (!MFA_AUDIT_OBSERVED_PATHS.has(ctx.path)) return
        const state = getMfaAuditHookState(ctx.context)
        if (!state?.receiptId) return

        if (state.deferFinalization) {
          // The owning W02 enrollment endpoint performs authoritative factor
          // read-back before finalizing this receipt. Do not resolve a successful
          // enrollment as an empty receipt inside the nested plugin hook.
          return
        }

        const failed = isMfaAuditFailureOutcome(ctx.context.returned)
        const outcomes: MfaAuditReceiptEvent[] = classifyMfaAuditHookOutcome({
          path: ctx.path,
          isChallenge: state.isChallenge,
          failed,
        }).map((outcome) => ({ ...outcome }))

        // Include lockout as part of this operation's durable plan so it is
        // retried under the same receipt if its outbox insert temporarily fails.
        if (failed &&
            (ctx.path === '/two-factor/verify-totp' || ctx.path === '/two-factor/verify-backup-code')) {
          try {
            const factor = await effectiveMfaFactorStateStore.readVerificationMaterial(state.userId)
            const lockUntilValue = factor?.lockedUntil
            const lockUntil = lockUntilValue instanceof Date
              ? lockUntilValue.getTime()
              : typeof lockUntilValue === 'string' ? Date.parse(lockUntilValue) : Number.NaN
            if (Number.isFinite(lockUntil) && lockUntil > Date.now()) {
              const lockoutIdempotencyKey = 'mfa-lock:' + state.userId + ':' + lockUntil
              outcomes.push({
                eventType: 'auth.mfa.locked',
                eventId: await deriveMfaAuditEventIdForIdempotencyKey(lockoutIdempotencyKey),
                result: 'rejected',
                reasonCode: 'VERIFICATION_LOCKOUT',
                idempotencyKey: lockoutIdempotencyKey,
              })
            }
          } catch {
            console.error(JSON.stringify({
              event: 'auth.mfa.lockout_state_read_failed',
              code: 'MFA_AUDIT_STATE_READ_FAILED',
            }))
          }
        }

        try {
          // Persist the terminal outcome before trying the ordinary outbox.
          // A failed outbox insert leaves READY work for the existing W02 Cron.
          await finalizeMfaAuditOperationReceiptWithRetry(effectiveMfaAuditReceiptStore!, state.receiptId, outcomes)
        } catch {
          // Do not turn a completed MFA mutation into a misleading failure:
          // the durable STARTED receipt will be surfaced as UNKNOWN if recovery
          // cannot establish its outcome after the stale-operation threshold.
          console.error(JSON.stringify({
            event: 'auth.mfa.audit_receipt_finalize_failed',
            code: 'MFA_AUDIT_RECEIPT_FINALIZE_FAILED',
          }))
          return
        }

        try {
          await effectiveMfaAuditReceiptStore!.reconcile()
        } catch {
          // The receipt is already durable; the scheduled publisher retries it.
          console.error(JSON.stringify({
            event: 'auth.mfa.audit_receipt_reconcile_failed',
            code: 'MFA_AUDIT_RECEIPT_RECONCILE_FAILED',
          }))
        }
      }),
    },
    } : {}),
    // W02 is the platform identity authority. Production Better Auth uses the
    // Neon PostgreSQL pool supplied by createLuckReadAuth; Payload is not an adapter.
    database,
    baseURL: runtimeUrls.authBaseUrl,
    basePath: '/api/auth',
    trustedOrigins: runtimeUrls.trustedOrigins,
    disabledPaths: [...LUCKREAD_DISABLED_USERNAME_ENDPOINTS],
    rateLimit: {
      customRules: LUCKREAD_BETTER_AUTH_RATE_LIMIT_CUSTOM_RULES,
      customStorage: createBetterAuthRateLimitStorage(env),
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 15,
      // Better Auth counts UTF-16 code units; W01 enforces the canonical 128-code-point cap.
      // Allow two UTF-16 code units per supplementary Unicode code point.
      maxPasswordLength: 256,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendPasswordResetEmail(env, { user, url })
      },
    },
    emailVerification: {
      // W02 commits the identity, registration idempotency and consent before
      // dispatching verification mail. Keep automatic sign-in disabled and
      // route delivery through the explicit W02 budget-gated operation so a
      // provider failure leaves a recoverable pending identity, not a partial
      // W01 profile projection.
      sendOnSignUp: false,
      sendOnSignIn: false,
      autoSignInAfterVerification: false,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        if (env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development') {
          console.info(JSON.stringify({ event: 'w02.better_auth.verification_email_started' }))
        }
        await sendVerificationEmail(env, { user, url })
        if (env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development') {
          console.info(JSON.stringify({ event: 'w02.better_auth.verification_email_completed' }))
        }
      },
      ...(postgresEmailVerifiedCallback ? {
        afterEmailVerification: async (user) => {
          await postgresEmailVerifiedCallback(String(user.id))
        },
      } : {}),
    },
    ...(postgresLifecycleAdapters ? {
      databaseHooks: {
        user: {
          create: {
            before: async () => {
              if (env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development') {
                console.info(JSON.stringify({ event: 'w02.better_auth.user_create_before' }))
              }
            },
            after: async (user) => {
              const developmentDiagnostics = env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development'
              if (developmentDiagnostics) console.info(JSON.stringify({ event: 'w02.better_auth.role_materialization_started' }))
              await runPostCommitUserCreateLifecycle({
                id: String(user.id),
                email: String(user.email ?? ''),
                username: typeof user.username === 'string' ? user.username : null,
              }, postgresLifecycleAdapters)
              if (developmentDiagnostics) console.info(JSON.stringify({ event: 'w02.better_auth.role_materialization_completed' }))
            },
          },
        },
      },
    } : {}),
    user: {
      // The PostgreSQL schema deliberately uses snake_case columns.
      // Map Better Auth's camelCase core fields to those exact column names.
      fields: {
        emailVerified: 'email_verified',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
      additionalFields: {
        username: {
          type: 'string',
          required: false,
          input: true,
          returned: true,
        },
        bio: {
          type: 'string',
          required: false,
          input: true,
          returned: true,
        },
        locale: {
          type: 'string',
          required: false,
          input: true,
          returned: true,
        },
        timezone: {
          type: 'string',
          required: false,
          input: true,
          returned: true,
        },
        accountState: {
          type: 'string',
          required: false,
          defaultValue: 'PENDING_VERIFICATION',
          input: false,
          returned: true,
          fieldName: 'account_state',
        },
        accountStateVersion: {
          type: 'number',
          required: false,
          defaultValue: 1,
          input: false,
          returned: true,
          fieldName: 'account_state_version',
        },
      },
    },
    account: {
      fields: {
        accountId: 'account_id',
        providerId: 'provider_id',
        userId: 'user_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    verification: {
      fields: {
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
      },
    },
    session: {
      fields: {
        expiresAt: 'expires_at',
        createdAt: 'created_at',
        updatedAt: 'updated_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        userId: 'user_id',
      },
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      modelName: 'session',
    },
    logger: {
      level: 'error',
      log: (level, message, ...args) => {
        const errors = args
          .filter((value): value is Error => value instanceof Error)
          .map((error) => ({
            name: error.name,
            message: sanitizeAuthDiagnostic(error.message),
          }))
        console.error(JSON.stringify({
          event: 'auth.better_auth.internal_error',
          level,
          message: sanitizeAuthDiagnostic(String(message)),
          errors,
        }))
      },
    },
    // High-privilege layers cannot rely on a long-lived trusted-device cookie.
    // Require a new TOTP challenge during credential sign-in rather than letting
    // clients mark a device as trusted for the default 30-day window.
    plugins: [createLuckReadUsernamePlugin(username), bearer(), twoFactor({
      issuer: 'LuckRead',
      trustDeviceMaxAge: 0,
      // Backup codes are recovery credentials: explicitly encrypt them at rest.
      backupCodeOptions: { storeBackupCodes: 'encrypted' },
      twoFactorCookieMaxAge: 10 * 60,
      allowPasswordless: false,
      skipVerificationOnEnable: false,
      // No email/SMS OTP sender is configured; the plugin rejects "otp"
      // enrollment when sendOTP is absent. Elevated authorization additionally
      // requires a persisted, TOTP-verified row in the twoFactor table.
      totpOptions: { allowPasswordless: false },
      // Plugin-contributed fields need the plugin schema mapping; the root
      // user.fields map alone does not rename twoFactorEnabled for this plugin.
      schema: {
        user: {
          fields: {
            twoFactorEnabled: 'two_factor_enabled',
          },
        },
      },
    })],
    advanced: {
      ipAddress: {
        // W02 trusts only the address Cloudflare writes at the edge, never client-supplied X-Forwarded-For.
        ipAddressHeaders: LUCKREAD_BETTER_AUTH_IP_ADDRESS_HEADERS,
      },
      // H5/PC and the canonical API hostname must share the same W02 session.
      crossSubDomainCookies: {
        enabled: true,
        domain: runtimeUrls.cookieDomain,
      },
      database: {
        // Fail closed and log actionable schema drift before it degrades
        // a registration/login request into an opaque database error.
        validateSchema: true,
        generateId: () => crypto.randomUUID(),
      },
    },
  })
}

const authInstances = new WeakMap<object, ReturnType<typeof buildLuckReadAuth>>()

// Each Worker invocation supplies its own edge-side Pool for the existing
// Neon Hyperdrive binding. The auth instance is reused only within that invocation.
export const createLuckReadAuth = (env: BetterAuthEnv) => {
  const runtime = getW02PostgresRuntime(env)
  const cached = authInstances.get(runtime.pool)
  if (cached) return cached

  const auth = buildLuckReadAuth(
    env,
    runtime.pool,
    'postgres',
    runtime.mfaFactorStateStore,
    {
      // Lifecycle callbacks deliberately expose completion, not Store result payloads.
      afterUserCreated: async (userId) => {
        await ensureBaseUserRolePostgres(runtime.pool, userId, new Date().toISOString())
        await scheduleUnverifiedRegistrationLifecycleActionsPostgres(runtime.pool, userId)
      },
      rollbackUserCreated: async ({ userId, email, username }) => {
        try {
          await cancelUnverifiedRegistrationLifecycleActionsPostgres(runtime.pool, userId)
        } catch {
          // The same-owner ON DELETE SET NULL FK prevents a rolled-back identity ID from remaining on an action.
          console.error(JSON.stringify({ event: 'auth.registration.lifecycle.cancel_before_rollback_failed', code: 'REGISTRATION_LIFECYCLE_CANCEL_FAILED' }))
        }
        await runtime.registrationRollbackStore.rollback({ userId, email, username })
      },
      afterEmailVerified: async (userId, now) => {
        const result = await activateEmailVerifiedAccountPostgres(runtime.pool, userId, now)
        try {
          await cancelUnverifiedRegistrationLifecycleActionsPostgres(runtime.pool, userId)
        } catch {
          // The eventual dispatcher must re-check canonical verification/state before any side effect.
          console.error(JSON.stringify({ event: 'auth.registration.lifecycle.cancel_after_verification_failed', code: 'REGISTRATION_LIFECYCLE_CANCEL_FAILED' }))
        }
        return result
      },
    },
    runtime.mfaAuditOperationReceiptStore,
  )
  authInstances.set(runtime.pool, auth)
  return auth
}
