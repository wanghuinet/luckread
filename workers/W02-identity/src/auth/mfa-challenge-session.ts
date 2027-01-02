import type { IdentityProvider } from './identity-provider-contract.js'
import { normalizeCookieHeader } from './public-route-utils.js'

export type MfaChallengeSessionInspection =
  | { ok: true }
  | { ok: false; reason: 'challenge_cookie_missing' | 'authenticated_session_present' | 'session_lookup_unavailable' | 'bearer_credential_present' }

/**
 * Distinguish a live authenticated session from a stale browser cookie.
 * Cookie presence is not proof that a session is still valid; Better Auth is
 * the authority and must perform a fresh, uncached session read.
 */
export async function inspectMfaChallengeSession(
  request: Request,
  auth: IdentityProvider,
): Promise<MfaChallengeSessionInspection> {
  const authorization = request.headers.get('authorization') ?? ''
  if (/^Bearer\s+\S+/i.test(authorization)) {
    return { ok: false, reason: 'bearer_credential_present' }
  }

  const cookieHeader = normalizeCookieHeader(request.headers.get('cookie') ?? '')
  const cookies = cookieHeader.split(';').map((part) => {
    const separator = part.indexOf('=')
    return separator < 0
      ? { name: part.trim(), value: '' }
      : { name: part.slice(0, separator).trim(), value: part.slice(separator + 1).trim() }
  })
  const hasChallengeCookie = cookies.some((cookie) =>
    /(^|[._-])two_factor$/i.test(cookie.name) && cookie.value.length > 0,
  )
  if (!hasChallengeCookie) return { ok: false, reason: 'challenge_cookie_missing' }

  const normalizedHeaders = new Headers(request.headers)
  if (cookieHeader) normalizedHeaders.set('cookie', cookieHeader)

  try {
    const session = await auth.getSession(normalizedHeaders, { fresh: true })
    if (session?.user?.id && session.session?.id) {
      return { ok: false, reason: 'authenticated_session_present' }
    }
  } catch {
    // Never treat an unavailable session authority as an expired session.
    return { ok: false, reason: 'session_lookup_unavailable' }
  }

  return { ok: true }
}
