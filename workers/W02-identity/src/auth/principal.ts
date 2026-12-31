import { createIdentityProvider } from './identity-provider.js'
import type { IdentityProviderEnv } from './identity-provider-contract.js'
import type { PrincipalAuthorityStore } from './principal-store.js'
import type { ResolvedRoleAssignment } from '../authz/role-assignment.js'
import { getW02PostgresRuntime } from '../neon/runtime.js'

type AuthSession = {
  user: {
    id: string
    email: string
    emailVerified?: boolean
    accountState?: string | null
    accountStateVersion?: number | null
  }
  session: {
    id: string
    expiresAt: Date
  }
}

export type AuthenticatedPrincipal = {
  userId: string
  email: string
  sessionId: string
  accountState: string
  accountStateVersion: number
  layer: string
  roleAssignments: ResolvedRoleAssignment[]
}

export type PrincipalResolverDependencies = {
  /** Provider injection is for controlled PostgreSQL rehearsal/admission only. */
  store?: PrincipalAuthorityStore
  /** A session reader already bound to the same provider as the injected store. */
  getSession?: (headers: Headers) => Promise<unknown>
}

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString()

/**
 * Resolve the authenticated Better Auth session and then reconcile the
 * authoritative W02 account lifecycle and effective authorization facts.
 *
 * Session lookup and principal authority use the same W02 Hyperdrive-backed
 * PostgreSQL runtime. The Store injection port supports isolated contract tests
 * and controlled PostgreSQL rehearsals without introducing a provider fallback.
 */
export async function resolveBetterAuthPrincipal(
  env: IdentityProviderEnv,
  request: Request,
  now = new Date().toISOString(),
  dependencies: PrincipalResolverDependencies = {},
): Promise<AuthenticatedPrincipal | null> {
  const isMfaStatusRequest = new URL(request.url).pathname === '/internal/auth/mfa/status'
  const diagnostic = (stage: string, extra: Record<string, unknown> = {}) => {
    if (!isMfaStatusRequest) return
    console.info(JSON.stringify({ event: 'auth.mfa.status.diagnostic', stage, ...extra }))
  }
  diagnostic('principal_store_initialization_started')
  const store = dependencies.store ?? getW02PostgresRuntime(env).principalAuthorityStore
  diagnostic('principal_store_initialized')
  diagnostic('session_lookup_started')
  let result: AuthSession | null
  try {
    result = (dependencies.getSession
      ? await dependencies.getSession(request.headers)
      : await createIdentityProvider(env).getSession(request.headers)) as AuthSession | null
    diagnostic('session_lookup_completed', { authenticated: Boolean(result?.user?.id && result.session?.id) })
  } catch (error) {
    diagnostic('session_lookup_failed', { errorType: error instanceof Error ? error.name : 'UNKNOWN' })
    throw error
  }

  if (!result?.user?.id || !result.session?.id) return null

  const expiresAt = toIso(result.session.expiresAt)
  if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.parse(now)) {
    return null
  }

  let accountState = typeof result.user.accountState === 'string'
    ? result.user.accountState
    : 'PENDING_VERIFICATION'

  let accountStateVersion = typeof result.user.accountStateVersion === 'number'
    ? result.user.accountStateVersion
    : 1

  // Better Auth's verified-email claim is the only proof accepted for this
  // idempotent recovery path. It repairs a callback interrupted after token
  // verification without allowing unverified sessions to obtain L2.
  if (result.user.emailVerified === true) {
    diagnostic('account_activation_reconciliation_started')
    const activation = await store.activateEmailVerifiedAccount(String(result.user.id), now)
    diagnostic('account_activation_reconciliation_completed', { accountState: activation.accountState })
    accountState = activation.accountState
    accountStateVersion = activation.accountStateVersion
    if (accountState === 'ACTIVE') {
      await store.ensureVerifiedUserRole(String(result.user.id), now)
    }
  }

  diagnostic('role_resolution_started')
  const layerResolution = await store.resolveGlobalLayer(
    String(result.user.id),
    accountState,
    now,
    true,
  )

  diagnostic('role_resolution_completed', { decision: layerResolution.decision, layerPresent: Boolean(layerResolution.layer) })
  if (layerResolution.decision !== 'ALLOW' || !layerResolution.layer) return null

  return {
    userId: String(result.user.id),
    email: String(result.user.email),
    sessionId: String(result.session.id),
    accountState,
    accountStateVersion,
    layer: layerResolution.layer,
    roleAssignments: layerResolution.roleAssignments ?? [],
  }
}
