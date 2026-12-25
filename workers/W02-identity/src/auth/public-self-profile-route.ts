import { getW02PostgresRuntime } from '../neon/runtime.js'
import { createIdentityProvider } from './identity-provider.js'
import { resolveBetterAuthPrincipal } from './principal.js'
import { readSelfIdentityProfile, selfProfileEtag, updateSelfIdentityProfile } from './self-profile.js'
import type { IdentityProviderEnv } from './identity-provider-contract.js'

const json = (body: unknown, status = 200, headers?: HeadersInit) => {
  const output = new Headers(headers)
  output.set('content-type', 'application/json; charset=utf-8')
  output.set('cache-control', 'no-store')
  return new Response(JSON.stringify(body), { status, headers: output })
}
const withCors = (response: Response, origin: string | null) => {
  if (!origin) return response
  const headers = new Headers(response.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-allow-credentials', 'true')
  headers.set('access-control-expose-headers', 'ETag')
  headers.set('vary', 'Origin')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
const error = (status: number, code: string, message: string, origin: string | null) =>
  withCors(json({ error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID().replaceAll('-', '') }, status), origin)

async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown | null> {
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    const length = Number(declared)
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) return null
  }
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        try { await reader.cancel() } catch {}
        return null
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return null }
}

async function checkLimit(binding: IdentityProviderEnv['AUTH_SESSION_READ_LIMITER'] | IdentityProviderEnv['AUTH_SESSION_WRITE_LIMITER'], keys: string[]) {
  if (!binding) return 'unavailable'
  try {
    const results = await Promise.all(keys.map(key => binding.limit({ key })))
    return results.every(result => result.success) ? 'ok' : 'limited'
  } catch { return 'unavailable' }
}

export async function handlePublicSelfProfileRequest(
  request: Request,
  env: IdentityProviderEnv,
  dependencies: {
    auth?: ReturnType<typeof createIdentityProvider>
    resolvePrincipal?: typeof resolveBetterAuthPrincipal
    getRuntime?: typeof getW02PostgresRuntime
  } = {},
): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  if (url.pathname !== '/v1/users/me') return error(404, 'NOT_FOUND', 'profile route not found', origin)
  if (request.method === 'OPTIONS') {
    if (!origin) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    if (!(await (dependencies.auth ?? createIdentityProvider(env)).isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
    return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, PATCH, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, if-match',
      'access-control-expose-headers': 'ETag',
      'access-control-max-age': '600',
      'cache-control': 'no-store',
      vary: 'Origin',
    } })
  }
  const auth = dependencies.auth ?? createIdentityProvider(env)
  if (origin && !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted', null)
  if (request.method === 'PATCH' && request.headers.has('cookie')) {
    const csrfOrigin = origin || request.headers.get('referer')
    if (!csrfOrigin || !(await auth.isTrustedOrigin(csrfOrigin))) {
      return error(403, 'INVALID_ORIGIN', 'a trusted Origin or Referer is required', null)
    }
  }
  if (request.method !== 'GET' && request.method !== 'PATCH') return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed', origin)
  if (request.method === 'PATCH' && request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return error(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json is required', origin)
  }

  let principal
  try { principal = await (dependencies.resolvePrincipal ?? resolveBetterAuthPrincipal)(env, request) } catch {
    return error(503, 'SERVICE_UNAVAILABLE', 'profile service unavailable', origin)
  }
  if (!principal) return error(401, 'UNAUTHENTICATED', 'authentication required', origin)
  if (principal.accountState !== 'ACTIVE') return error(403, 'ACCOUNT_NOT_ACTIVE', 'account is not active', origin)

  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
  const limiter = request.method === 'GET' ? env.AUTH_SESSION_READ_LIMITER : env.AUTH_SESSION_WRITE_LIMITER
  const budget = await checkLimit(limiter, ['self-profile:user:' + principal.userId, 'self-profile:ip:' + ip])
  if (budget === 'limited') return error(429, 'RATE_LIMITED', 'profile requests are temporarily limited', origin)
  if (budget !== 'ok') return error(503, 'SERVICE_UNAVAILABLE', 'profile service unavailable', origin)

  let postgres: ReturnType<typeof getW02PostgresRuntime>
  try { postgres = (dependencies.getRuntime ?? getW02PostgresRuntime)(env) } catch {
    return error(503, 'SERVICE_UNAVAILABLE', 'profile service unavailable', origin)
  }
  try {
    if (request.method === 'GET') {
      const data = await readSelfIdentityProfile(postgres.pool, principal.userId)
      if (!data) return error(404, 'NOT_FOUND', 'profile not found', origin)
      return withCors(json(data, 200, { ETag: await selfProfileEtag(data) }), origin)
    }
    if (!request.headers.get('If-Match')?.trim()) return error(428, 'PRECONDITION_REQUIRED', 'If-Match is required', origin)
    const body = await readBoundedJson(request, 8192)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return error(422, 'VALIDATION_FAILED', 'invalid profile request', origin)
    const data = await updateSelfIdentityProfile(postgres.pool, principal.userId, body as Record<string, unknown>, request.headers.get('If-Match')!.trim())
    if (!data) return error(404, 'NOT_FOUND', 'profile not found', origin)
    return withCors(json({ data }, 200, { ETag: await selfProfileEtag(data) }), origin)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : ''
    if (message === 'PROFILE_PRECONDITION_FAILED') return error(412, 'PRECONDITION_FAILED', 'profile changed before this request was applied', origin)
    if (message === 'PROFILE_ETAG_INVALID') return error(428, 'PRECONDITION_REQUIRED', 'valid If-Match is required', origin)
    if (message === 'PROFILE_FIELDS_INVALID' || message.startsWith('PROFILE_FIELD_') || message === 'PROFILE_DISPLAY_NAME_REQUIRED') {
      return error(422, 'VALIDATION_FAILED', 'invalid profile fields', origin)
    }
    return error(503, 'SERVICE_UNAVAILABLE', 'profile service unavailable', origin)
  }
}
