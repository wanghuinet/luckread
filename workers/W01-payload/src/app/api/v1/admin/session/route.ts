import { getBetterAuthPrincipal, getW02SelfIdentityProfile, W02AuthClientError } from '@/auth/w02-session-client'

const responseHeaders = {
  'cache-control': 'no-store',
  vary: 'Cookie',
}

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: responseHeaders,
})

/**
 * Minimal W01 public gate for the Payload Admin login redirect. It exposes no
 * identity/profile data and never grants access itself; Payload's own admin
 * access function revalidates W02 again on every protected operation.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await getBetterAuthPrincipal(request)
    if (
      principal.active !== true ||
      principal.accountState !== 'ACTIVE'
    ) {
      return json({ data: { canAccessAdmin: false } }, 401)
    }
    if (principal.layer !== 'L7' && principal.layer !== 'L8') {
      return json({ data: { canAccessAdmin: false } }, 403)
    }

    const profile = await getW02SelfIdentityProfile(request)
    if (
      profile.id !== principal.userId ||
      profile.email.toLowerCase() !== principal.email.toLowerCase()
    ) {
      return json({ error: { code: 'ADMIN_PROFILE_NOT_READY' } }, 503)
    }

    return json({ data: { canAccessAdmin: true } })
  } catch (error) {
    if (error instanceof W02AuthClientError && error.status === 401) {
      return json({ data: { canAccessAdmin: false } }, 401)
    }
    return json({ error: { code: 'ADMIN_SESSION_UNAVAILABLE' } }, 503)
  }
}
