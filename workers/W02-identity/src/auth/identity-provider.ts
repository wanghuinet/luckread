import { buildLuckReadAuth, createLuckReadAuth } from './better-auth.js'
import type {
  IdentityProvider,
  IdentityProviderEnv,
  IdentitySession,
  IdentitySessionReadOptions,
} from './identity-provider-contract.js'

type BetterAuthAdapterInstance = ReturnType<typeof buildLuckReadAuth>

/**
 * Translate one Better Auth instance into the stable LuckRead-owned port.
 * This injection seam is used by disposable PostgreSQL rehearsals that build
 * a provider instance against an isolated local pool.
 */
export function createIdentityProviderFromAdapter(provider: BetterAuthAdapterInstance): IdentityProvider {
  return {
    handleRequest(request) {
      return provider.handler(request)
    },

    async getSession(headers: Headers, options: IdentitySessionReadOptions = {}) {
      const query = options.fresh
        ? { disableCookieCache: true, disableRefresh: true }
        : {}
      return await provider.api.getSession({ headers, query }) as IdentitySession | null
    },

    async getSessionTokenCookieName() {
      const context = await provider.$context
      return context.authCookies.sessionToken.name
    },

    async isTrustedOrigin(origin: string) {
      const context = await provider.$context
      return context.isTrustedOrigin(origin, { allowRelativePaths: false })
    },
  }
}

/** Production factory: W02's Neon runtime owns the provider instance cache. */
export function createIdentityProvider(env: IdentityProviderEnv): IdentityProvider {
  return createIdentityProviderFromAdapter(createLuckReadAuth(env))
}
