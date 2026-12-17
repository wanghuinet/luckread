import { createLuckReadAuth } from './better-auth.js'
import type {
  IdentityProvider,
  IdentityProviderEnv,
  IdentitySession,
  IdentitySessionReadOptions,
} from './identity-provider-contract.js'

/**
 * Stable LuckRead-owned provider port.
 *
 * Better Auth request handling, session API options, cookie metadata, and
 * provider-specific response shapes are translated only in this adapter.
 * Domain services consume this interface instead of the upstream instance.
 */
export function createIdentityProvider(env: IdentityProviderEnv): IdentityProvider {
  const provider = createLuckReadAuth(env)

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
