import { createIdentityProvider } from './identity-provider.js'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'
import { getW02PostgresRuntime } from '../neon/runtime.js'
import { handleCurrentUserSessionList } from './session-list.js'
import { handleCurrentUserSessionRevoke } from './session-revoke.js'
import { handleCurrentUserSessionLogout } from './session-logout.js'
import { resolveBetterAuthPrincipal } from './principal.js'

type PublicSessionRouteDependencies = {
  auth?: IdentityProvider
  list?: typeof handleCurrentUserSessionList
  revoke?: typeof handleCurrentUserSessionRevoke
  logout?: typeof handleCurrentUserSessionLogout
}

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: { 'cache-control': 'no-store' },
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const readSetCookies = (headers: Headers): string[] => {
  const enhanced = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof enhanced.getSetCookie === 'function') return enhanced.getSetCookie.call(headers)
  const value = headers.get('set-cookie')
  return value ? [value] : []
}

const withCors = (response: Response, origin: string | null): Response => {
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-allow-credentials', 'true')
  headers.set('access-control-expose-headers', 'X-LuckRead-Session-Token')
  headers.set('vary', 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)

export async function handlePublicSessionRequest(
  request: Request,
  env: IdentityProviderEnv,
  dependencies: PublicSessionRouteDependencies = {},
): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const auth = dependencies.auth ?? createIdentityProvider(env)

  if (request.method === 'OPTIONS') {
    if (!origin || !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, idempotency-key',
      'access-control-expose-headers': 'X-LuckRead-Session-Token',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      vary: 'Origin',
    } })
  }
  if (origin && !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)

  if (url.pathname === '/v1/auth/session' && request.method === 'GET') {
    let upstream: Response
    try {
      const headers = new Headers(request.headers)
      headers.delete('host')
      upstream = await auth.handleRequest(new Request('https://luckread-w02.internal/api/auth/get-session', {
        method: 'GET',
        headers,
      }))
    } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'authentication service unavailable', origin)
    }
    if (upstream.status === 401 || upstream.status === 403) return error(401, 'UNAUTHENTICATED', 'a valid session is required', origin)
    if (!upstream.ok) return error(upstream.status >= 500 ? 503 : upstream.status, 'SESSION_LOOKUP_FAILED', 'session lookup failed', origin)
    let payload: unknown = null
    try { payload = await upstream.clone().json() } catch {}
    if (!isRecord(payload) || !isRecord(payload.session) || !isRecord(payload.user) ||
        typeof payload.session.id !== 'string' || typeof payload.session.expiresAt !== 'string' ||
        typeof payload.user.id !== 'string' || typeof payload.user.email !== 'string' ||
        typeof payload.user.emailVerified !== 'boolean') {
      return error(401, 'UNAUTHENTICATED', 'a valid session is required', origin)
    }
    const responseHeaders = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    const token = upstream.headers.get('set-auth-token')?.trim()
    if (token) responseHeaders.set('X-LuckRead-Session-Token', token)
    for (const cookie of readSetCookies(upstream.headers)) responseHeaders.append('set-cookie', cookie)
    return withCors(new Response(JSON.stringify({
      data: {
        session: { id: payload.session.id, expiresAt: payload.session.expiresAt },
        user: {
          id: payload.user.id,
          email: payload.user.email,
          name: typeof payload.user.name === 'string' ? payload.user.name : null,
          emailVerified: payload.user.emailVerified,
          image: typeof payload.user.image === 'string' ? payload.user.image : null,
        },
      },
      requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
    }), { status: 200, headers: responseHeaders }), origin)
  }

  if (url.pathname === '/v1/auth/principal' && request.method === 'GET') {
    try {
      const principal = await resolveBetterAuthPrincipal(env, request)
      if (!principal) return error(401, 'UNAUTHENTICATED', 'a valid session is required', origin)
      const limiter = env.AUTH_SESSION_READ_LIMITER
      if (!limiter) return error(503, 'SERVICE_UNAVAILABLE', 'principal service unavailable', origin)
      const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
      const budgets = await Promise.all([
        limiter.limit({ key: 'public-principal:user:' + principal.userId }),
        limiter.limit({ key: 'public-principal:ip:' + ip }),
      ])
      if (budgets.some(budget => !budget.success)) return error(429, 'RATE_LIMITED', 'principal reads are temporarily limited', origin)
      return withCors(json({
        data: {
          active: principal.accountState === 'ACTIVE',
          userId: principal.userId,
          accountState: principal.accountState,
        },
        requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
      }), origin)
    } catch {
      return error(503, 'SERVICE_UNAVAILABLE', 'principal service unavailable', origin)
    }
  }

  let postgres: ReturnType<typeof getW02PostgresRuntime>
  try { postgres = getW02PostgresRuntime(env) } catch {
    return error(503, 'SERVICE_UNAVAILABLE', 'session service unavailable', origin)
  }
  if (url.pathname === '/v1/auth/logout' && request.method === 'POST') {
    const response = await (dependencies.logout ?? handleCurrentUserSessionLogout)(env, request, {
      store: postgres.sessionLogoutStore,
      auth,
    })
    const headers = new Headers(response.headers)
    headers.delete('set-auth-token')
    headers.delete('X-LuckRead-Session-Token')
    return withCors(new Response(response.body, { status: response.status, statusText: response.statusText, headers }), origin)
  }

  if (url.pathname === '/v1/auth/sessions' && request.method === 'GET') {
    const rawLimit = url.searchParams.get('limit')
    const limit = rawLimit === null ? 20 : Number(rawLimit)
    const cursor = url.searchParams.get('cursor')
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (cursor !== null && (!cursor || cursor.length > 256))) {
      return error(400, 'VALIDATION_FAILED', 'invalid session list query', origin)
    }
    const headers = new Headers(request.headers)
    headers.set('content-type', 'application/json')
    const internalRequest = new Request('https://luckread-w02.internal/internal/auth/session/list', {
      method: 'POST',
      headers,
      body: JSON.stringify({ limit, ...(cursor === null ? {} : { cursor }) }),
    })
    const response = await (dependencies.list ?? handleCurrentUserSessionList)(env, internalRequest, {
      store: postgres.sessionListStore,
    })
    return withCors(response, origin)
  }

  const revokeMatch = /^\/v1\/auth\/sessions\/([A-Za-z0-9._~-]{1,128})$/.exec(url.pathname)
  if (revokeMatch && request.method === 'DELETE') {
    if (!request.headers.get('Idempotency-Key')?.trim()) return error(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key is required', origin)
    const headers = new Headers(request.headers)
    headers.set('content-type', 'application/json')
    const internalRequest = new Request('https://luckread-w02.internal/internal/auth/session/revoke-by-id', {
      method: 'POST',
      headers,
      body: JSON.stringify({ sessionId: decodeURIComponent(revokeMatch[1]) }),
    })
    const response = await (dependencies.revoke ?? handleCurrentUserSessionRevoke)(env, internalRequest, {
      store: postgres.sessionRevocationStore,
    })
    if (!response.ok) return withCors(response, origin)
    return withCors(new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }), origin)
  }

  return error(404, 'NOT_FOUND', 'session route not found', origin)
}
