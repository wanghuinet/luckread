import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { getBetterAuthPrincipal } from '@/auth/w02-session-client'

type SearchParams = {
  returnTo?: string | string[]
}

/**
 * Reuse the canonical W02/Better Auth login and MFA flow. An already
 * authenticated L7/L8 administrator can return directly to Payload Admin.
 */
export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const requested = Array.isArray(params.returnTo) ? params.returnTo[0] : params.returnTo
  const requestedPath = requested?.split(/[?#]/, 1)[0]
  const requestedSegments = requestedPath?.split('/') ?? []
  const safeAdminPath =
    requestedPath === '/admin' ||
    (requestedPath?.startsWith('/admin/') === true &&
      !requestedSegments.some((segment) => segment === '.' || segment === '..'))
  const safeReturnTo =
    requested && safeAdminPath && !requested.startsWith('//') && !requested.includes('\\')
      ? requested
      : '/admin'

  let authorized = false
  try {
    const incomingHeaders = await headers()
    const principal = await getBetterAuthPrincipal(new Request('https://luckread-w01.internal/admin/login', {
      headers: incomingHeaders,
    }))
    authorized =
      principal.active === true &&
      principal.accountState === 'ACTIVE' &&
      (principal.layer === 'L7' || principal.layer === 'L8')
  } catch {
    // No valid W02 session (including an incomplete MFA challenge): continue
    // through the canonical login screen, which owns Turnstile and MFA UX.
  }

  if (authorized) redirect(safeReturnTo)
  redirect('/login?returnTo=' + encodeURIComponent(safeReturnTo))
}
