import type { AuthStrategy } from 'payload'

import { getBetterAuthPrincipal, W02AuthClientError, type BetterAuthPrincipal } from '@/auth/w02-session-client'

// W02 owns Better Auth sessions and account authority. Payload only maps the
// verified W02 principal to its local profile projection.
export const betterAuthPayloadStrategy: AuthStrategy = {
  name: 'luckread-better-auth',
  authenticate: async ({ payload, headers }) => {
    let principal: BetterAuthPrincipal
    try {
      principal = await getBetterAuthPrincipal(new Request('https://luckread-w01.internal/payload-auth', {
        method: 'POST',
        headers: new Headers(headers),
      }))
    } catch (error) {
      // An invalid/revoked session is an ordinary unauthenticated request.
      // Infrastructure failures are still fail-closed, but are observable
      // without logging cookies, authorization headers, or user identifiers.
      if (error instanceof W02AuthClientError && error.status === 401) {
        return { user: null }
      }

      console.error(JSON.stringify({
        event: 'auth.payload_strategy.w02_unavailable',
        code: error instanceof W02AuthClientError
          ? error.code ?? 'W02_AUTH_UNAVAILABLE'
          : 'W02_AUTH_REQUEST_FAILED',
        status: error instanceof W02AuthClientError ? error.status : 503,
      }))
      return { user: null }
    }

    if (principal.active !== true || typeof principal.userId !== 'string' || typeof principal.layer !== 'string') {
      return { user: null }
    }

    try {
      const users = await payload.find({
        collection: 'users',
        where: { identityId: { equals: principal.userId } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
      const existing = users.docs[0]
      if (!existing) return { user: null }
      return { user: { collection: 'users', ...existing } }
    } catch {
      // A missing/unavailable W01 projection must never authenticate a
      // different profile or fall back to Payload-native credentials.
      console.error(JSON.stringify({
        event: 'auth.payload_strategy.profile_projection_failed',
        code: 'W01_PROFILE_LOOKUP_FAILED',
      }))
      return { user: null }
    }
  },
}
