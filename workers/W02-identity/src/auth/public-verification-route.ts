import { createIdentityProvider } from './identity-provider.js'
import type { IdentityProvider, IdentityProviderEnv } from './identity-provider-contract.js'

const PUBLIC_ORIGIN = 'https://luckread.com'
const MAX_TOKEN_LENGTH = 512

const error = (status: number, code: string, message: string) => Response.json({
  error: { code, message, details: {} },
  requestId: 'req_' + crypto.randomUUID().replaceAll('-', ''),
}, { status, headers: { 'cache-control': 'no-store' } })

function readToken(url: URL): string | null {
  const tokens = url.searchParams.getAll('token')
  if (tokens.length !== 1) return null
  const token = tokens[0]
  if (!token || token.length < 16 || token.length > MAX_TOKEN_LENGTH || !/^[A-Za-z0-9._~-]+$/.test(token)) return null
  return token
}

export async function handlePublicVerificationCompletion(
  request: Request,
  env: IdentityProviderEnv,
  dependencies: { auth?: IdentityProvider } = {},
): Promise<Response> {
  if (request.method !== 'GET') return error(405, 'METHOD_NOT_ALLOWED', 'method not allowed')
  const url = new URL(request.url)
  const token = readToken(url)
  if (!token) return error(400, 'VERIFICATION_TOKEN_INVALID', 'verification link is invalid or expired')
  const auth = dependencies.auth ?? createIdentityProvider(env)
  const origin = request.headers.get('origin')
  if (origin && !(await auth.isTrustedOrigin(origin))) return error(403, 'INVALID_ORIGIN', 'origin is not trusted')

  const upstreamUrl = new URL('/api/auth/verify-email', 'https://luckread-w02.internal')
  upstreamUrl.searchParams.set('token', token)
  upstreamUrl.searchParams.set('callbackURL', PUBLIC_ORIGIN + '/login?verified=1')
  const headers = new Headers({ origin: PUBLIC_ORIGIN })
  for (const name of ['cf-connecting-ip', 'cf-ray', 'user-agent', 'accept-language']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await auth.handleRequest(new Request(upstreamUrl, { method: 'GET', headers, redirect: 'manual' }))
  } catch (cause) {
    const rawMessage = cause instanceof Error ? cause.message : ''
    const safeMessage = rawMessage
      .replace(/postgres(?:ql)?:\\/\\/[^\\s"'<>]+/gi, '[redacted-postgres-url]')
      .replace(/(password|secret|token|cookie|authorization)\\s*[:=]\\s*[^,\\s]+/gi, '$1=[redacted]')
      .replace(/[A-Za-z0-9._~-]{48,}/g, '[redacted-value]')
      .replace(/[\\r\\n\\t]+/g, ' ')
      .slice(0, 160)
    const errorCode = cause && typeof cause === 'object' && 'code' in cause &&
      typeof cause.code === 'string' ? cause.code : undefined
    console.error(JSON.stringify({
      event: 'auth.verification.upstream_failed',
      errorType: cause instanceof Error ? cause.name : 'UNKNOWN',
      ...(errorCode ? { errorCode } : {}),
      ...(safeMessage ? { safeMessage } : {}),
    }))
    return error(503, 'SERVICE_UNAVAILABLE', 'verification service unavailable')
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get('location')
    if (!location) return error(502, 'UPSTREAM_RESPONSE_INVALID', 'verification service unavailable')
    try {
      const safe = new URL(location, PUBLIC_ORIGIN)
      if (safe.origin !== PUBLIC_ORIGIN) return error(502, 'UPSTREAM_RESPONSE_INVALID', 'verification service unavailable')
      return new Response(null, { status: 302, headers: {
        location: safe.toString(),
        'cache-control': 'no-store',
      } })
    } catch {
      return error(502, 'UPSTREAM_RESPONSE_INVALID', 'verification service unavailable')
    }
  }

  if (upstream.ok) {
    return new Response(null, { status: 302, headers: { location: PUBLIC_ORIGIN + '/login?verified=1', 'cache-control': 'no-store' } })
  }
  if (upstream.status === 429) return new Response(null, { status: 302, headers: { location: PUBLIC_ORIGIN + '/login?verification=retry', 'cache-control': 'no-store' } })
  if (upstream.status >= 500) {
    console.error(JSON.stringify({
      event: 'auth.verification.upstream_unavailable',
      status: upstream.status,
    }))
    return error(503, 'SERVICE_UNAVAILABLE', 'verification service unavailable')
  }
  return new Response(null, { status: 302, headers: { location: PUBLIC_ORIGIN + '/login?verification=invalid', 'cache-control': 'no-store' } })
}
