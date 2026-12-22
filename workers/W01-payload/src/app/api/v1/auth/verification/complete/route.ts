import { getCloudflareContext } from '@opennextjs/cloudflare'
import {
  enforceAuthRateLimit,
  TrafficLimitError,
  rateLimitResponse,
} from '../../../../../../auth/traffic-limit.js'

type W02VerificationService = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

const PUBLIC_ORIGIN = 'https://luckread.com'
const MAX_VERIFICATION_TOKEN_LENGTH = 512

const errorResponse = (status: number, code: string, message: string) => Response.json({
  error: { code, message, details: {} },
  requestId: crypto.randomUUID(),
}, {
  status,
  headers: { 'cache-control': 'no-store' },
})

function readVerificationToken(requestUrl: URL): string | null {
  const tokens = requestUrl.searchParams.getAll('token')
  if (tokens.length !== 1) return null
  const token = tokens[0]
  if (!token || token.length < 16 || token.length > MAX_VERIFICATION_TOKEN_LENGTH ||
      !/^[A-Za-z0-9._~-]+$/.test(token)) return null
  return token
}

function safeRedirectLocation(value: string): string | null {
  try {
    const location = new URL(value, PUBLIC_ORIGIN)
    if (location.origin !== PUBLIC_ORIGIN) return null
    return location.toString()
  } catch {
    return null
  }
}

/**
 * The email's one-time token is the authorization for this public completion
 * route. W01 never exposes Better Auth's raw /api/auth/verify-email endpoint;
 * it forwards only the validated token to W02 over the private Service Binding.
 */
export async function GET(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url)
  const token = readVerificationToken(requestUrl)
  if (!token) return errorResponse(400, 'VALIDATION_FAILED', '验证链接无效或已过期，请重新发送验证邮件。')

  const clientIp = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
  try {
    await enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER', ['ip:' + clientIp])
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证服务暂时不可用，请稍后重试。')
  }

  let context: Awaited<ReturnType<typeof getCloudflareContext>>
  try {
    context = await getCloudflareContext({ async: true })
  } catch {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证服务暂时不可用，请稍后重试。')
  }
  const service = (context.env as unknown as { W02_AUTH?: W02VerificationService }).W02_AUTH
  if (!service) return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证服务暂时不可用，请稍后重试。')

  const upstreamUrl = new URL('/api/auth/verify-email', 'https://luckread-w02.internal')
  upstreamUrl.searchParams.set('token', token)
  upstreamUrl.searchParams.set('callbackURL', PUBLIC_ORIGIN + '/login?verified=1')
  const correlationId = crypto.randomUUID()
  const headers = new Headers({
    origin: PUBLIC_ORIGIN,
    'x-luckread-caller': 'W01',
    'x-luckread-transport-version': '1.0',
    'x-luckread-correlation-id': correlationId,
  })
  for (const name of ['cf-connecting-ip', 'cf-ray', 'user-agent']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await service.fetch(new Request(upstreamUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
    }))
  } catch {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证服务暂时不可用，请稍后重试。')
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    const location = upstream.headers.get('location')
    const safeLocation = location ? safeRedirectLocation(location) : null
    if (!safeLocation) return errorResponse(502, 'UPSTREAM_RESPONSE_INVALID', '验证服务暂时不可用，请稍后重试。')
    return new Response(null, {
      status: upstream.status,
      headers: {
        location: safeLocation,
        'cache-control': 'no-store',
      },
    })
  }
  if (upstream.status >= 500) {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', '验证服务暂时不可用，请稍后重试。')
  }

  const responseHeaders = new Headers({ 'cache-control': 'no-store' })
  const contentType = upstream.headers.get('content-type')
  if (contentType) responseHeaders.set('content-type', contentType)
  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: responseHeaders,
  })
}
