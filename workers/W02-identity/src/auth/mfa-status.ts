import { resolveBetterAuthPrincipal } from './principal.js'
import type { AuthenticatedPrincipal } from './principal.js'
import type { IdentityProviderEnv } from './identity-provider-contract.js'

export type AuthoritativeMfaStatus = {
  enabled: boolean
  verified: boolean
  enrolledAt: string | null
  /** True only for a reserved, persisted factor that has not been verified. */
  pendingEnrollment: boolean
}

export interface MfaStatusStore {
  read(userId: string, now: Date): Promise<AuthoritativeMfaStatus | null>
}

export type MfaStatusHandlerDependencies = {
  store?: MfaStatusStore
  resolvePrincipal?: (
    env: IdentityProviderEnv,
    request: Request,
  ) => Promise<Pick<AuthenticatedPrincipal, 'userId' | 'accountState'> | null>
}

const response = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

/**
 * Private W02 handler for a W01-originated status read.
 * Identity is derived from the real Better Auth session; no user ID is accepted
 * from the request body or query string.
 */
export async function handleMfaStatusRequest(
  env: IdentityProviderEnv,
  request: Request,
  dependencies: MfaStatusHandlerDependencies = {},
): Promise<Response> {
  if (
    request.headers.get('X-LuckRead-Caller') !== 'W02-PUBLIC' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0'
  ) {
    return response({ error: { code: 'FORBIDDEN', message: 'authorized W01 service boundary required' } }, 403)
  }

  let diagnosticStage = 'principal_resolution'
  const diagnostic = (stage: string, extra: Record<string, unknown> = {}) => console.info(JSON.stringify({
    event: 'auth.mfa.status.diagnostic', stage, ...extra,
  }))
  try {
    const resolvePrincipal = dependencies.resolvePrincipal ?? resolveBetterAuthPrincipal
    diagnostic('principal_resolution_started')
    const principal = await resolvePrincipal(env, request)
    diagnostic('principal_resolution_completed', { authenticated: Boolean(principal), active: principal?.accountState === 'ACTIVE' })
    if (!principal || principal.accountState !== 'ACTIVE') {
      return response({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } }, 401)
    }
    const store = dependencies.store
    if (!store) throw new Error('W02_MFA_STATUS_POSTGRES_STORE_REQUIRED')
    diagnosticStage = 'status_store_read'
    diagnostic('status_store_read_started')
    const status = await store.read(principal.userId, new Date())
    diagnostic('status_store_read_completed', { found: Boolean(status) })
    if (!status) return response({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } }, 401)
    return response({ data: status })
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.mfa.status.diagnostic_failed',
      stage: diagnosticStage,
      errorType: error instanceof Error ? error.name : 'UNKNOWN',
    }))
    // AUTH-007 schema is still gated; a missing table or failed read is a
    // closed service failure, never an inferred "MFA disabled" response.
    return response({ error: { code: 'SERVICE_UNAVAILABLE', message: 'MFA status unavailable' } }, 503)
  }
}
