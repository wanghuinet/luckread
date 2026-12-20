import { createIdentityProvider } from './auth/identity-provider.js'
import type { IdentityProviderEnv, RateLimitBinding } from './auth/identity-provider-contract.js'
import { getW02PostgresRuntime } from './neon/runtime.js'
import { publishPendingAccountStateEventsPostgres } from './neon/account-state-publication-journal-publisher-postgres.js'
import { publishPendingSessionRevocationEventsPostgres } from './neon/session-revocation-publisher-postgres.js'
import { publishPendingMfaAuditEventsPostgres } from './neon/mfa-audit-publication-journal-publisher-postgres.js'
import { reconcileMfaAuditOperationReceiptsPostgres } from './neon/mfa-audit-operation-receipt-reconciler-postgres.js'
import { runScheduledPublicationTicks } from './auth/scheduled-publication.js'
import { resolveLayerForSubject } from './authz/role-layer-store.js'
import { grantCreatorBusinessRoleWithStore, RoleAssignmentCommandError } from './authz/role-assignment-command.js'
import { mayApproveRoleGrant } from './authz/role-grant-approval-policy.js'
import { AccountStateTransitionError, type AccountState } from './account/account-state-transition.js'
import { RegistrationRollbackStoreError } from './auth/registration-rollback-store.js'
import { prepareRegistrationIdentity, recoverExistingRegistrationIdentity, RegistrationPrepareError } from './auth/registration-prepare.js'
import { handleRegistrationOperationRequest } from './auth/registration-operation-route.js'
import { enforceEmailVerificationSendBudget } from './auth/email-verification-send-budget.js'
import { pruneExpiredEmailVerificationSendBudgetsPostgres } from './neon/email-verification-send-budget-postgres.js'
import { resolveBetterAuthPrincipal } from './auth/principal.js'
import { handleCurrentUserSessionList } from './auth/session-list.js'
import { handleCurrentUserSessionRevoke } from './auth/session-revoke.js'
import { handleCurrentUserSessionLogout } from './auth/session-logout.js'
import { handleUsernameChangeRequest, handleUsernameStateRequest } from './auth/username-change.js'
import { normalizeMentionHandles, resolveCanonicalMentionTargets } from './auth/mention-identity.js'
import { resolveUsernameRedirectTarget } from './auth/username-redirects.js'
import { normalizePublicProfileUserIds, readAuthoritativeAccountState, readPublicIdentityProfile, readPublicIdentityProfileByUsername, readPublicIdentityProfiles } from './auth/public-profile.js'
import { readSelfIdentityProfile, selfProfileEtag, updateSelfIdentityProfile } from './auth/self-profile.js'
import { handleMfaStatusRequest } from './auth/mfa-status.js'
import { handleMfaEnrollmentStartRequest } from './auth/mfa-enrollment-start.js'
import { handleMfaEnrollmentConfirmRequest } from './auth/mfa-enrollment-confirm.js'
import { verifyTargetBoundSingleApproval, L8BootstrapApprovalError } from './authz/l8-genesis-bootstrap-approval.js'
import { L8BootstrapCommandError } from './authz/l8-genesis-bootstrap-command.js'
import { L8BootstrapReadinessError } from './authz/l8-genesis-bootstrap-readiness.js'
import { bootstrapSuperAdminPostgres, checkL8BootstrapReadinessPostgres } from './neon/l8-genesis-bootstrap-postgres.js'

interface Env extends IdentityProviderEnv {
  AUTH_SESSION_READ_LIMITER: RateLimitBinding
  AUTH_SESSION_WRITE_LIMITER: RateLimitBinding
  AUTH013_QUEUE: Queue
  AUTH013_PROJECTION_QUEUE: Queue
}

const readJsonBody = async <T>(request: Request): Promise<T | null> => {
  try {
    const body = await request.json<T>()
    return body && typeof body === 'object' ? body : null
  } catch {
    return null
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  },
})

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let postgres: ReturnType<typeof getW02PostgresRuntime>
    try {
      postgres = getW02PostgresRuntime(env)
    } catch {
      return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'identity service unavailable' } }, 503)
    }
    const url = new URL(request.url)

    if (url.pathname === '/api/auth' || url.pathname.startsWith('/api/auth/')) {
      if (request.method === 'POST' && url.pathname === '/api/auth/send-verification-email') {
        try {
          const budget = await enforceEmailVerificationSendBudget(request, env, postgres.pool)
          // A generic accepted response avoids revealing whether the target
          // address exists or whether its resend budget has been exhausted.
          if (budget.applicable && !budget.allowed) {
            return new Response(null, {
              status: 202,
              headers: { 'cache-control': 'no-store' },
            })
          }
        } catch {
          return json({
            error: {
              code: 'SERVICE_UNAVAILABLE',
              message: 'verification email service unavailable',
            },
          }, 503)
        }
      }

      const developmentDiagnostics = env.CLOUDFLARE_ENV?.trim().toLowerCase() === 'development'
      if (developmentDiagnostics) {
        console.info(JSON.stringify({
          event: 'w02.better_auth.request_started',
          method: request.method,
          path: url.pathname,
        }))
      }
      try {
        const response = await createIdentityProvider(env).handleRequest(request)
        if (developmentDiagnostics) {
          console.info(JSON.stringify({
            event: 'w02.better_auth.request_completed',
            method: request.method,
            path: url.pathname,
            status: response.status,
          }))
        }
        return response
      } catch (error) {
        const value = error && typeof error === 'object' ? error as { code?: unknown; name?: unknown } : {}
        const code = typeof value.code === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(value.code)
          ? value.code
          : undefined
        if (developmentDiagnostics) {
          console.error(JSON.stringify({
            event: 'w02.better_auth.request_failed',
            method: request.method,
            path: url.pathname,
            errorName: typeof value.name === 'string' ? value.name : 'UNKNOWN',
            ...(code ? { code } : {}),
          }))
        }
        return json({ error: { code: 'AUTHENTICATION_SERVICE_UNAVAILABLE', message: 'authentication service unavailable' } }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/account/transition') {
      const body = await readJsonBody<{
        subjectId?: unknown
        targetUserId?: unknown
        to?: unknown
        reason?: unknown
        expectedVersion?: unknown
      }>(request)

      if (
        !body ||
        typeof body.subjectId !== 'string' ||
        typeof body.targetUserId !== 'string' ||
        typeof body.to !== 'string' ||
        typeof body.reason !== 'string' ||
        typeof body.expectedVersion !== 'number' ||
        !Number.isSafeInteger(body.expectedVersion) ||
        body.expectedVersion < 1
      ) {
        return json(
          { error: { code: 'VALIDATION_FAILED', message: 'invalid account-state transition request' } },
          400,
        )
      }

      try {
        const transitionStore = postgres.accountStateTransitionStore
        const result = await transitionStore.transition({
          subjectId: body.subjectId,
          targetUserId: body.targetUserId,
          to: body.to as AccountState,
          reason: body.reason,
          expectedVersion: body.expectedVersion as number,
        })

        // Publish the committed AUTH-013 journal promptly instead of waiting
        // for the next minute-level scheduled publication tick. The durable
        // journal remains the retry source if either queue destination fails.
        try {
          await publishPendingAccountStateEventsPostgres(postgres.pool, {
            auth013: env.AUTH013_QUEUE,
            projection: env.AUTH013_PROJECTION_QUEUE,
          })
        } catch {
          console.error(JSON.stringify({
            event: 'auth.account_state.immediate_projection_publish_deferred',
            code: 'AUTH013_IMMEDIATE_PUBLISH_FAILED',
          }))
        }

        return json({
          from: result.from,
          to: result.to,
          auditEventId: result.eventId,
        })
      } catch (error) {
        const code = error instanceof AccountStateTransitionError
          ? error.code
          : 'JOURNAL_PERSISTENCE_FAILED'
        const status =
          code === 'FORBIDDEN' ? 403 :
          code === 'NOT_FOUND' ? 404 :
          code === 'CONFLICT' ? 412 :
          code === 'INVALID_STATE' ? 409 :
          code === 'PRECONDITION_FAILED' ? 412 :
          code === 'INVALID_INPUT' ? 400 :
          503

        return json({
          error: {
            code:
              status === 403 ? 'PERMISSION_DENIED' :
              status === 404 ? 'NOT_FOUND' :
              status === 409 ? 'INVALID_STATE' :
              status === 412 ? 'PRECONDITION_FAILED' :
              status === 400 ? 'VALIDATION_FAILED' :
              'SERVICE_UNAVAILABLE',
            message:
              status === 403 ? 'permission denied' :
              status === 404 ? 'user account not found' :
              status === 409 ? 'invalid account-state transition' :
              status === 412 ? 'account-state precondition failed' :
              status === 400 ? 'invalid account-state request' :
              'account-state service unavailable',
          },
        }, status)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/principal') {
      try {
        const principal = await resolveBetterAuthPrincipal(env, request)
        if (!principal) return json({ active: false }, 401)

        return json({
          active: true,
          userId: principal.userId,
          email: principal.email,
          sessionId: principal.sessionId,
          accountState: principal.accountState,
          accountStateVersion: principal.accountStateVersion,
          layer: principal.layer,
          roleAssignments: principal.roleAssignments,
        })
      } catch {
        return json({ active: false }, 503)
      }
    }

    if (url.pathname === '/internal/identity/profile/me' && (request.method === 'GET' || request.method === 'PATCH')) {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      try {
        const principal = await resolveBetterAuthPrincipal(env, request)
        if (!principal) return json({ error: { code: 'UNAUTHENTICATED', message: 'authentication required' } }, 401)
        if (principal.accountState !== 'ACTIVE') return json({ error: { code: 'ACCOUNT_NOT_ELIGIBLE', message: 'account is not active' } }, 403)
        if (request.method === 'GET') {
          const data = await readSelfIdentityProfile(postgres.pool, principal.userId)
          if (!data) return json({ error: { code: 'NOT_FOUND', message: 'profile not found' } }, 404)
          return new Response(JSON.stringify({ data }), {
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ETag: await selfProfileEtag(data) },
          })
        }
        const ifMatch = request.headers.get('If-Match')?.trim() ?? ''
        if (!ifMatch) return json({ error: { code: 'PRECONDITION_REQUIRED', message: 'If-Match is required' } }, 428)
        const body = await readJsonBody<Record<string, unknown>>(request)
        if (!body || Array.isArray(body)) return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid profile request' } }, 422)
        const data = await updateSelfIdentityProfile(postgres.pool, principal.userId, body, ifMatch)
        if (!data) return json({ error: { code: 'NOT_FOUND', message: 'profile not found' } }, 404)
        return new Response(JSON.stringify({ data }), {
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ETag: await selfProfileEtag(data) },
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (message === 'PROFILE_PRECONDITION_FAILED') return json({ error: { code: 'PRECONDITION_FAILED', message: 'profile changed before this request was applied' } }, 412)
        if (message === 'PROFILE_ETAG_INVALID') return json({ error: { code: 'PRECONDITION_REQUIRED', message: 'valid If-Match is required' } }, 428)
        if (message === 'PROFILE_FIELDS_INVALID' || message.startsWith('PROFILE_FIELD_') || message === 'PROFILE_DISPLAY_NAME_REQUIRED') {
          return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid profile fields' } }, 422)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'profile service unavailable' } }, 503)
      }
    }

    const publicAccountStateMatch = /^\/internal\/identity\/account-state\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname)
    if (publicAccountStateMatch && request.method === 'GET') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        !['W01', 'W04'].includes(request.headers.get('X-LuckRead-Caller') ?? '') ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
        !request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
        request.headers.has('Authorization') ||
        request.headers.has('Cookie')
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      try {
        const data = await readAuthoritativeAccountState(postgres.pool, publicAccountStateMatch[1])
        if (!data) return json({ error: { code: 'NOT_FOUND', message: 'user account not found' } }, 404)
        return json({ data })
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'account state lookup unavailable' } }, 503)
      }
    }

    const publicProfileMatch = /^\/internal\/identity\/profiles\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname)
    if (publicProfileMatch && request.method === 'GET') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      try {
        const data = await readPublicIdentityProfile(postgres.pool, publicProfileMatch[1])
        return data
          ? json({ data })
          : json({ error: { code: 'NOT_FOUND', message: 'user not found' } }, 404)
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'profile lookup unavailable' } }, 503)
      }
    }

    const publicProfileByUsernameMatch = /^\/internal\/identity\/profiles\/by-username\/([A-Za-z0-9]{6,32})$/.exec(url.pathname)
    if (publicProfileByUsernameMatch && request.method === 'GET') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      try {
        const data = await readPublicIdentityProfileByUsername(postgres.pool, publicProfileByUsernameMatch[1])
        return data
          ? json({ data })
          : json({ error: { code: 'NOT_FOUND', message: 'user not found' } }, 404)
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'profile lookup unavailable' } }, 503)
      }
    }

    if (url.pathname === '/internal/identity/profiles/resolve' && request.method === 'POST') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      const body = await readJsonBody<{ userIds?: unknown }>(request)
      const userIds = normalizePublicProfileUserIds(body?.userIds)
      if (!userIds) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid public profile batch request' } }, 400)
      }
      try {
        const data = await readPublicIdentityProfiles(postgres.pool, userIds)
        return json({ data })
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'profile batch lookup unavailable' } }, 503)
      }
    }

    if (url.pathname === '/internal/identity/mentions/resolve' && request.method === 'POST') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      const body = await readJsonBody<{ handles?: unknown }>(request)
      const handles = normalizeMentionHandles(body?.handles)
      if (!handles) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid mention resolver request' } }, 400)
      }
      try {
        const data = await resolveCanonicalMentionTargets(postgres.pool, handles)
        return json({ data })
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'identity lookup unavailable' } }, 503)
      }
    }

    const usernameRedirectMatch = /^\/internal\/identity\/username-redirects\/([A-Za-z0-9]{6,32})$/.exec(url.pathname)
    if (usernameRedirectMatch && request.method === 'GET') {
      if (
        url.hostname !== 'luckread-w02.internal' ||
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }
      try {
        const data = await resolveUsernameRedirectTarget(postgres.pool, usernameRedirectMatch[1])
        return data ? json({ data }) : json({ error: { code: 'NOT_FOUND', message: 'username redirect not found' } }, 404)
      } catch {
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'username redirect lookup unavailable' } }, 503)
      }
    }


    if (request.method === 'POST' && url.pathname === '/internal/auth/registration/execute') {
      return handleRegistrationOperationRequest(
        request,
        env,
        postgres,
        (authRequest) => createIdentityProvider(env).handleRequest(authRequest),
      )
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/registration/prepare') {
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const body = await readJsonBody<{ email?: unknown; username?: unknown; password?: unknown }>(request)
      if (
        !body ||
        typeof body.email !== 'string' ||
        body.email.trim().length < 3 ||
        body.email.trim().length > 254 ||
        typeof body.username !== 'string' ||
        body.username.trim().length < 1 ||
        body.username.trim().length > 64 ||
        typeof body.password !== 'string' ||
        body.password.length < 15 ||
        body.password.length > 256
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration prepare request' } }, 400)
      }

      try {
        const auth = createIdentityProvider(env)
        const result = await prepareRegistrationIdentity({
          request,
          body: {
            email: body.email,
            username: body.username,
            password: body.password,
          },
          authHandler: (authRequest) => auth.handleRequest(authRequest),
          store: postgres.registrationRollbackStore,
        })
        return json(result)
      } catch (error) {
        if (error instanceof RegistrationPrepareError) {
          const status =
            error.code === 'INVALID_INPUT' ? 400 :
            error.code === 'INVALID_ORIGIN' ? 403 :
            error.code === 'CONFLICT' ? 409 : 503
          return json({
            error: {
              code: error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED' :
                error.code === 'INVALID_ORIGIN' ? 'INVALID_ORIGIN' :
                error.code === 'CONFLICT' ? 'REGISTRATION_UNAVAILABLE' : 'SERVICE_UNAVAILABLE',
              message: 'registration identity preparation unavailable',
            },
          }, status)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration identity preparation unavailable' } }, 503)
      }
    }


    if (request.method === 'POST' && url.pathname === '/internal/auth/registration/recover-existing') {
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const body = await readJsonBody<{ email?: unknown; username?: unknown; password?: unknown }>(request)
      if (
        !body ||
        typeof body.email !== 'string' ||
        body.email.trim().length < 3 ||
        body.email.trim().length > 254 ||
        typeof body.username !== 'string' ||
        body.username.trim().length < 1 ||
        body.username.trim().length > 64 ||
        typeof body.password !== 'string' ||
        body.password.length < 15 ||
        body.password.length > 256
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration recovery request' } }, 400)
      }

      try {
        const auth = createIdentityProvider(env)
        const result = await recoverExistingRegistrationIdentity({
          request,
          body: {
            email: body.email,
            username: body.username,
            password: body.password,
          },
          authHandler: (authRequest) => auth.handleRequest(authRequest),
          store: postgres.registrationRollbackStore,
        })
        return json({ userId: result.userId, accountState: result.accountState })
      } catch (error) {
        if (error instanceof RegistrationPrepareError) {
          const status =
            error.code === 'INVALID_INPUT' ? 400 :
            error.code === 'CONFLICT' ? 409 : 503
          return json({
            error: {
              code: error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED' :
                error.code === 'CONFLICT' ? 'REGISTRATION_RECOVERY_UNAVAILABLE' : 'SERVICE_UNAVAILABLE',
              message: 'registration identity recovery unavailable',
            },
          }, status)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration identity recovery unavailable' } }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/registration/identity-confirmation') {
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const body = await readJsonBody<{ userId?: unknown; email?: unknown }>(request)
      if (
        !body ||
        typeof body.userId !== 'string' ||
        body.userId.length < 1 ||
        body.userId.length > 128 ||
        typeof body.email !== 'string' ||
        body.email.trim().length < 3 ||
        body.email.trim().length > 254
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration identity confirmation request' } }, 400)
      }

      try {
        const confirmation = await postgres.registrationRollbackStore.confirmIdentity({
          userId: body.userId,
          email: body.email,
        })
        return json(confirmation)
      } catch (error) {
        if (error instanceof RegistrationRollbackStoreError && error.code === 'INVALID_INPUT') {
          return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration identity confirmation request' } }, 400)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration identity confirmation unavailable' } }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/registration/rollback') {
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const body = await readJsonBody<{ userId?: unknown; email?: unknown; username?: unknown }>(request)
      if (!body || typeof body.userId !== 'string' || body.userId.length === 0 || body.userId.length > 128 ||
          typeof body.email !== 'string' || body.email.length === 0 || typeof body.username !== 'string' || body.username.length === 0) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid registration rollback request' } }, 400)
      }

      try {
        const rollbackStore = postgres.registrationRollbackStore
        const result = await rollbackStore.rollback({
          userId: body.userId,
          email: body.email,
          username: body.username,
        })
        return json(result)
      } catch (error) {
        if (error instanceof RegistrationRollbackStoreError) {
          const status = error.code === 'INVALID_INPUT' ? 400 : 412
          return json({
            error: {
              code: error.code === 'INVALID_INPUT' ? 'VALIDATION_FAILED' : 'PRECONDITION_FAILED',
              message: error.code === 'INVALID_INPUT'
                ? 'invalid registration rollback request'
                : error.message,
            },
          }, status)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'registration rollback unavailable' } }, 503)
      }
    }
    if (request.method === 'POST' && url.pathname === '/internal/auth/mfa/enrollment/start') {
      return handleMfaEnrollmentStartRequest(env, request, {
        store: postgres.mfaEnrollmentStartStore,
        auth: createIdentityProvider(env),
      })
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/mfa/enrollment/confirm') {
      return handleMfaEnrollmentConfirmRequest(env, request, {
        store: postgres.mfaEnrollmentConfirmStore,
        receiptStore: postgres.mfaAuditOperationReceiptStore,
        statusStore: postgres.mfaStatusStore,
        auth: createIdentityProvider(env),
      })
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/mfa/status') {
      return handleMfaStatusRequest(env, request, { store: postgres.mfaStatusStore })
    }

    if (url.pathname === '/internal/auth/username/state' && request.method === 'GET') {
      return handleUsernameStateRequest(env, request, new Date(), postgres.usernameChangeStore)
    }

    if (url.pathname === '/internal/auth/username/change' && request.method === 'POST') {
      return handleUsernameChangeRequest(env, request, new Date(), postgres.usernameChangeStore)
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/session/list') {
      return handleCurrentUserSessionList(env, request, { store: postgres.sessionListStore })
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/session/revoke-by-id') {
      return handleCurrentUserSessionRevoke(env, request, { store: postgres.sessionRevocationStore })
    }

    if (request.method === 'POST' && url.pathname === '/internal/auth/session/logout') {
      return handleCurrentUserSessionLogout(env, request, {
        store: postgres.sessionLogoutStore,
        auth: createIdentityProvider(env),
      })
    }

    if (request.method === 'POST' && url.pathname === '/internal/authz/resolve-layer') {
      const body = await readJsonBody<{ subjectId?: unknown }>(request)
      if (!body || typeof body.subjectId !== 'string' || body.subjectId.length < 1 || body.subjectId.length > 128) {
        return json({ decision: 'DENY' }, 400)
      }

      try {
        // The store reads W02-owned account state and evaluates the current
        // role assignments. Neither accountState nor evaluation time is
        // accepted from the internal caller.
        const result = await resolveLayerForSubject(
          postgres.roleLayerStore,
          body.subjectId,
          new Date().toISOString(),
        )
        return json(result)
      } catch {
        return json({ decision: 'DENY' }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/authz/bootstrap-super-admin/readiness') {
      // This is a read-only preflight. It independently verifies the same
      // protected GitHub workflow identity and target-bound single protected environment approval as
      // the write route but never calls the grant command.
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const authorization = request.headers.get('authorization') ?? ''
      const tokenMatch = authorization.match(/^Bearer\s+(\S+)$/i)
      if (!tokenMatch || tokenMatch[1].length > 8192) {
        return json({ error: { code: 'UNAUTHENTICATED', message: 'GitHub workflow identity token required' } }, 401)
      }

      const body = await readJsonBody<{ requestPrNumber?: unknown; githubToken?: unknown }>(request)
      if (
        !body ||
        !Number.isSafeInteger(body.requestPrNumber) ||
        Number(body.requestPrNumber) < 1 ||
        Number(body.requestPrNumber) > 2_147_483_647 ||
        typeof body.githubToken !== 'string' ||
        body.githubToken.length < 20 ||
        body.githubToken.length > 4096
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid bootstrap readiness envelope' } }, 400)
      }

      try {
        const approval = await verifyTargetBoundSingleApproval({
          oidcToken: tokenMatch[1],
          githubToken: body.githubToken,
          requestPrNumber: body.requestPrNumber as number,
        })
        const readiness = await checkL8BootstrapReadinessPostgres(postgres.pool, approval)
        return json({ data: readiness })
      } catch (error) {
        if (error instanceof L8BootstrapApprovalError) {
          const status =
            error.code === 'OIDC_FORBIDDEN' || error.code === 'SINGLE_APPROVAL_ENVIRONMENT_NOT_CONFIGURED' ? 403 :
            error.code === 'PR_NOT_MERGED' || error.code === 'REQUEST_FILE_MISSING' || error.code === 'REQUEST_PR_SCOPE_INVALID' ? 409 :
            error.code === 'REQUEST_EXPIRED_OR_INVALID' ? 412 :
            error.code === 'VALIDATION_FAILED' || error.code === 'OIDC_INVALID' ? 400 : 503
          return json({
            error: {
              code: error.code,
              message: status === 403 ? 'single protected environment approval or trusted workflow identity was denied' :
                status === 409 ? 'bootstrap request PR is not an eligible merged request' :
                status === 412 ? 'bootstrap request has expired or violates the request contract' :
                status === 400 ? 'bootstrap evidence was invalid' :
                'bootstrap evidence verification is temporarily unavailable',
            },
          }, status)
        }
        if (error instanceof L8BootstrapReadinessError) {
          const status =
            error.code === 'REQUEST_EXPIRED_OR_INVALID' ? 412 :
            error.code === 'TARGET_NOT_ELIGIBLE' || error.code === 'VERIFIED_ROLE_REQUIRED' ? 403 :
            error.code === 'L8_ALREADY_EXISTS' || error.code === 'BOOTSTRAP_ALREADY_CONSUMED' ? 409 :
            error.code === 'ROLE_MAPPING_INVALID' || error.code === 'SCHEMA_NOT_READY' ? 503 : 400
          return json({
            error: {
              code: error.code,
              message: status === 400 ? 'invalid readiness request' :
                status === 403 ? 'target account is not eligible for bootstrap' :
                status === 409 ? 'the one-time L8 bootstrap path is no longer available' :
                status === 412 ? 'bootstrap request has expired' :
                'required production schema or authorization state is not ready',
            },
          }, status)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'L8 bootstrap readiness unavailable' } }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/authz/bootstrap-super-admin') {
      // First-L8 bootstrap is workflow-authenticated, not application-session-authenticated.
      // W01 is only the public boundary; W02 independently verifies GitHub OIDC, the merged
      // target-bound request PR, one required environment reviewer, one-time state, and the grant.
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
      }

      const authorization = request.headers.get('authorization') ?? ''
      const tokenMatch = authorization.match(/^Bearer\s+(\S+)$/i)
      if (!tokenMatch || tokenMatch[1].length > 8192) {
        return json({ error: { code: 'UNAUTHENTICATED', message: 'GitHub workflow identity token required' } }, 401)
      }

      const body = await readJsonBody<{ requestPrNumber?: unknown; githubToken?: unknown }>(request)
      if (
        !body ||
        !Number.isSafeInteger(body.requestPrNumber) ||
        Number(body.requestPrNumber) < 1 ||
        Number(body.requestPrNumber) > 2_147_483_647 ||
        typeof body.githubToken !== 'string' ||
        body.githubToken.length < 20 ||
        body.githubToken.length > 4096
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid bootstrap request envelope' } }, 400)
      }

      try {
        const approval = await verifyTargetBoundSingleApproval({
          oidcToken: tokenMatch[1],
          githubToken: body.githubToken,
          requestPrNumber: body.requestPrNumber as number,
        })
        const grant = await bootstrapSuperAdminPostgres(postgres.pool, approval)
        return json({
          data: {
            ...grant,
            approvalRef: 'github-pr:' + approval.requestPrNumber + '@' + approval.requestMergeSha,
            approvedReviewers: approval.approvedReviewers,
          },
        })
      } catch (error) {
        if (error instanceof L8BootstrapApprovalError) {
          const status =
            error.code === 'OIDC_FORBIDDEN' || error.code === 'SINGLE_APPROVAL_ENVIRONMENT_NOT_CONFIGURED' ? 403 :
            error.code === 'PR_NOT_MERGED' || error.code === 'REQUEST_FILE_MISSING' || error.code === 'REQUEST_PR_SCOPE_INVALID' ? 409 :
            error.code === 'REQUEST_EXPIRED_OR_INVALID' ? 412 :
            error.code === 'VALIDATION_FAILED' || error.code === 'OIDC_INVALID' ? 400 : 503
          return json({
            error: {
              code: error.code,
              message: status === 403 ? 'single protected environment approval or trusted workflow identity was denied' :
                status === 409 ? 'bootstrap request PR is not an eligible merged request' :
                status === 412 ? 'bootstrap request has expired or violates the request contract' :
                status === 400 ? 'bootstrap evidence was invalid' :
                'bootstrap evidence verification is temporarily unavailable',
            },
          }, status)
        }
        if (error instanceof L8BootstrapCommandError) {
          const status =
            error.code === 'VALIDATION_FAILED' ? 400 :
            error.code === 'TARGET_NOT_ELIGIBLE' || error.code === 'VERIFIED_ROLE_REQUIRED' ? 403 :
            error.code === 'BOOTSTRAP_ALREADY_CONSUMED' || error.code === 'L8_ALREADY_EXISTS' ? 409 :
            error.code === 'REQUEST_EXPIRED_OR_INVALID' ? 412 : 503
          return json({
            error: {
              code: error.code,
              message:
                status === 400 ? 'invalid L8 bootstrap command' :
                status === 403 ? 'target account is not eligible for bootstrap' :
                status === 409 ? 'the one-time L8 bootstrap path is no longer available' :
                status === 412 ? 'bootstrap request has expired' :
                'L8 bootstrap could not be committed',
            },
          }, status)
        }
        return json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'L8 bootstrap service unavailable' } }, 503)
      }
    }

    if (request.method === 'POST' && url.pathname === '/internal/authz/role-assignment') {
      // W08 owns the creator application/scope appointment. W02 independently
      // authenticates the approving administrator and remains the sole writer
      // of RoleAssignment. This path is private to the W08 service binding.
      if (
        request.headers.get('X-LuckRead-Caller') !== 'W08' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
      ) {
        return json({ error: { code: 'FORBIDDEN', message: 'authorized internal caller required' } }, 403)
      }

      const actor = await resolveBetterAuthPrincipal(env, request).catch(() => null)
      if (!actor) return json({ error: { code: 'UNAUTHENTICATED', message: 'authenticated approver required' } }, 401)
      if (actor.accountState !== 'ACTIVE') {
        return json({ error: { code: 'PERMISSION_DENIED', message: 'an active approver is required' } }, 403)
      }

      const body = await readJsonBody<{
        subjectId?: unknown
        roleId?: unknown
        scopeType?: unknown
        scopeId?: unknown
        approvalRef?: unknown
      }>(request)
      if (
        !body ||
        typeof body.subjectId !== 'string' ||
        typeof body.roleId !== 'string' ||
        typeof body.scopeType !== 'string' ||
        !(body.scopeId === null || typeof body.scopeId === 'string') ||
        typeof body.approvalRef !== 'string'
      ) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'invalid role assignment command' } }, 400)
      }

      if (body.roleId !== 'creator' || body.scopeType !== 'global' || body.scopeId !== null) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'only global L3 creator grants are admitted by this endpoint' } }, 400)
      }
      if (!mayApproveRoleGrant(actor.layer)) {
        return json({ error: { code: 'PERMISSION_DENIED', message: 'L7/L8 approval is required' } }, 403)
      }

      try {
        const creatorRoleGrantStore = postgres.creatorRoleGrantStore
        const result = await grantCreatorBusinessRoleWithStore(creatorRoleGrantStore, {
          subjectId: body.subjectId,
          roleId: body.roleId as 'creator',
          scopeType: body.scopeType as 'global',
          scopeId: body.scopeId,
          approvalRef: body.approvalRef,
        })
        return json({ ...result, approvedBy: actor.userId })
      } catch (error) {
        const code = error instanceof RoleAssignmentCommandError ? error.code : 'ROLE_ASSIGNMENT_WRITE_FAILED'
        const status =
          code === 'VALIDATION_FAILED' ? 400 :
          code === 'ROLE_MAPPING_INVALID' ? 409 :
          code === 'TARGET_NOT_ELIGIBLE' || code === 'VERIFIED_ROLE_REQUIRED' ? 403 :
          code === 'ROLE_ASSIGNMENT_CONFLICT' || code === 'ROLE_ASSIGNMENT_ALREADY_ACTIVE' ? 409 : 503
        return json({
          error: {
            code,
            message:
              status === 400 ? 'invalid role assignment command' :
              status === 403 ? 'target account is not eligible for this role' :
              status === 409 ? 'role assignment conflicts with current authorization state' :
              'role assignment service unavailable',
          },
        }, status)
      }
    }

    return new Response(null, { status: 404 })
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    // Safe runtime marker: no user, event, queue payload, or database identifiers.
    console.info('W02 scheduled publication tick', {
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
    })
    const postgres = getW02PostgresRuntime(env)
    try {
      const pruned = await pruneExpiredEmailVerificationSendBudgetsPostgres(postgres.pool)
      if (pruned > 0) {
        console.info(JSON.stringify({
          event: 'auth.email_verification.send_budget_retention_pruned',
          prunedCount: pruned,
        }))
      }
    } catch {
      console.error(JSON.stringify({
        event: 'auth.email_verification.send_budget_retention_prune_failed',
        code: 'EMAIL_VERIFICATION_SEND_BUDGET_RETENTION_PRUNE_FAILED',
      }))
    }
    await runScheduledPublicationTicks([
      {
        name: 'account-state',
        publish: () => publishPendingAccountStateEventsPostgres(postgres.pool, {
          auth013: env.AUTH013_QUEUE,
          projection: env.AUTH013_PROJECTION_QUEUE,
        }),
      },
      {
        name: 'session-audit',
        publish: () => publishPendingSessionRevocationEventsPostgres(postgres.pool, env.AUTH013_QUEUE),
      },
      {
        name: 'mfa-audit',
        publish: async () => {
          let receiptSummary = { selected: 0, emitted: 0, failed: 0, unknown: 0 }
          try {
            receiptSummary = await reconcileMfaAuditOperationReceiptsPostgres(postgres.pool)
          } catch {
            console.error(JSON.stringify({
              event: 'auth.mfa.audit_receipt_reconcile_failed',
              code: 'MFA_AUDIT_RECEIPT_RECONCILE_FAILED',
            }))
            receiptSummary.failed = 1
          }
          const publication = await publishPendingMfaAuditEventsPostgres(postgres.pool, env.AUTH013_QUEUE)
          return {
            ...publication,
            receiptSelected: receiptSummary.selected,
            receiptEmitted: receiptSummary.emitted,
            receiptFailed: receiptSummary.failed,
            receiptUnknown: receiptSummary.unknown,
          }
        },
      },
    ])
  },
}
