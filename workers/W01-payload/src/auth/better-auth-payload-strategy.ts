import type { AuthStrategy } from 'payload'

import { getBetterAuthPrincipal, getW02SelfIdentityProfile, W02AuthClientError, type BetterAuthPrincipal } from '@/auth/w02-session-client'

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

    let projectionStage = 'payload.find.initial'
    try {
      const findProjection = async (stage: string) => {
        projectionStage = stage
        const users = await payload.find({
          collection: 'users',
          where: { identityId: { equals: principal.userId } },
          limit: 1,
          depth: 0,
          overrideAccess: true,
        })
        return users.docs[0]
      }

      let projection = await findProjection('payload.find.initial')
      if (!projection) {
        // Ordinary users must never be provisioned into the Payload Admin
        // collection. Only W02's currently effective L7/L8 layer may repair
        // the transitional numeric-ID projection needed by Payload Admin.
        if (principal.layer !== 'L7' && principal.layer !== 'L8') return { user: null }

        projectionStage = 'w02.profile.read'
        const profile = await getW02SelfIdentityProfile(new Request('https://luckread-w01.internal/payload-admin-projection', {
          method: 'GET',
          headers: new Headers(headers),
        }))
        if (
          profile.id !== principal.userId ||
          profile.email.toLowerCase() !== principal.email.toLowerCase() ||
          !/^[A-Za-z0-9]{6,32}$/.test(profile.username) ||
          !profile.displayName.trim() ||
          profile.displayName.length > 80 ||
          (profile.bio !== null && profile.bio.length > 300) ||
          (profile.avatar !== null && profile.avatar.length > 2048) ||
          (profile.locale !== null && profile.locale.length > 35) ||
          (profile.timezone !== null && profile.timezone.length > 64)
        ) {
          return { user: null }
        }

        // Recheck the live role after reading the profile so a revoked/expired
        // L7/L8 grant cannot be used to create a new admin projection.
        projectionStage = 'w02.principal.recheck'
        const confirmedPrincipal = await getBetterAuthPrincipal(new Request('https://luckread-w01.internal/payload-admin-projection-confirm', {
          method: 'POST',
          headers: new Headers(headers),
        }))
        if (
          confirmedPrincipal.active !== true ||
          confirmedPrincipal.accountState !== 'ACTIVE' ||
          confirmedPrincipal.userId !== principal.userId ||
          confirmedPrincipal.email.toLowerCase() !== principal.email.toLowerCase() ||
          (confirmedPrincipal.layer !== 'L7' && confirmedPrincipal.layer !== 'L8')
        ) {
          return { user: null }
        }

        try {
          projectionStage = 'payload.create'
          projection = await payload.create({
            collection: 'users',
            data: {
              email: profile.email,
              identityId: principal.userId,
              username: profile.username,
              displayName: profile.displayName,
              ...(profile.bio !== null ? { bio: profile.bio } : {}),
              ...(profile.avatar !== null ? { avatar: profile.avatar } : {}),
              locale: profile.locale ?? 'en-US',
              timezone: profile.timezone ?? 'UTC',
            },
            depth: 0,
            overrideAccess: true,
          })
        } catch (createError) {
          // Two simultaneous first logins may race on identityId/username.
          // Re-read the unique identity mapping; never fall back to a different
          // user or accept a projection for another W02 principal.
          projection = await findProjection('payload.find.after_create_conflict')
          if (!projection) {
            // Preserve the original create failure for the outer safe
            // diagnostic; replacing it with a generic Error hides SQLSTATE.
            projectionStage = 'payload.create'
            throw createError
          }
        }
      }

      return { user: { collection: 'users', ...projection } }

    } catch (error) {
      // Emit only the failing stage, error class and PostgreSQL SQLSTATE.
      // Never log the driver message, query, credentials, or identity values.
      const readSqlState = (value: unknown, depth = 0): string | undefined => {
        if (!value || typeof value !== 'object' || depth > 2) return undefined
        const candidate = value as { code?: unknown; cause?: unknown }
        if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
          return candidate.code
        }
        return readSqlState(candidate.cause, depth + 1)
      }
      console.error(JSON.stringify({
        event: 'auth.payload_strategy.profile_projection_failed',
        code: 'W01_PROFILE_LOOKUP_FAILED',
        stage: projectionStage,
        errorName: error instanceof Error ? error.name : typeof error,
        databaseCode: readSqlState(error) ?? null,
      }))
      return { user: null }
    }
  },
}
