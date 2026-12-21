import { getCloudflareContext } from '@opennextjs/cloudflare'

import {
  enforceAuthRateLimit,
  TrafficLimitError,
  rateLimitResponse,
} from '@/auth/traffic-limit'

type W02ServiceBinding = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

// Better Auth's raw handler is not a public API. APP/H5/PC use the
// contract-owned /api/v1/auth routes, which validate DTOs and normalize
// session credentials. Keep this method-aware allowlist deliberately empty
// until a concrete raw endpoint is approved in the AUTH contract and has
// route-level security tests. In particular, every two-factor/* endpoint
// must remain reachable only through W01's dedicated MFA routes.
const publicBetterAuthEndpointMethods: ReadonlyMap<string, ReadonlySet<string>> =
  new Map()

const errorResponse = (
  status: number,
  code: string,
  message: string,
) =>
  new Response(
    JSON.stringify({
      error: { code, message, details: {} },
      requestId: `req_${crypto.randomUUID()}`,
    }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    },
  )

const handler = async (
  request: Request,
  context: { params: Promise<{ segments?: string[] }> },
) => {
  const { segments = [] } = await context.params
  const endpoint = segments.join('/')

  if (!endpoint) return new Response(null, { status: 404 })

  // Raw Better Auth endpoints are not a public registration contract.
  // Registration is exposed only through the versioned W01 ingress adapter,
  // which forwards to W02's terminal registration command. Keep raw sign-up
  // and verification-send routes denied to prevent a parallel authority path.
  const canonicalW01AuthEndpoints = new Set([
    'sign-up/email',
    'send-verification-email',
    'change-password',
    'request-password-reset',
    'reset-password',
  ])

  if (canonicalW01AuthEndpoints.has(endpoint)) {
    return errorResponse(
      404,
      'NOT_FOUND',
      'This authentication operation is not available at this endpoint',
    )
  }

  const allowedMethods = publicBetterAuthEndpointMethods.get(endpoint)
  if (!allowedMethods?.has(request.method)) {
    return errorResponse(
      404,
      'NOT_FOUND',
      'This authentication operation is not available at this endpoint',
    )
  }

  if (request.method === 'POST' && endpoint === 'sign-in/email') {
    try {
      const clientIp =
        request.headers.get('cf-connecting-ip')?.trim() || 'unknown'

      await enforceAuthRateLimit(
        request,
        'AUTH_LOGIN_LIMITER',
        ['ip:' + clientIp],
      )
    } catch (error) {
      if (error instanceof TrafficLimitError) return rateLimitResponse(request)

      return errorResponse(
        503,
        'SERVICE_UNAVAILABLE',
        'Authentication service unavailable',
      )
    }
  }

  try {
    const contextCf = await getCloudflareContext({ async: true })
    const service = (
      contextCf.env as unknown as { W02_AUTH?: W02ServiceBinding }
    ).W02_AUTH

    if (!service) {
      return errorResponse(
        503,
        'SERVICE_UNAVAILABLE',
        'Authentication service unavailable',
      )
    }

    const upstreamUrl = new URL(request.url)
    upstreamUrl.protocol = 'https:'
    upstreamUrl.hostname = 'luckread-w02.internal'
    upstreamUrl.pathname = '/api/auth/' + endpoint

    const headers = new Headers(request.headers)
    headers.delete('host')
    headers.delete('content-length')

    const upstream = await service.fetch(
      new Request(upstreamUrl.toString(), {
        method: request.method,
        headers,
        body:
          request.method === 'GET' || request.method === 'HEAD'
            ? undefined
            : request.body,
        redirect: 'manual',
      }),
    )

    const responseHeaders = new Headers(upstream.headers)
    responseHeaders.set('cache-control', 'no-store')

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  } catch {
    return errorResponse(
      503,
      'SERVICE_UNAVAILABLE',
      'Authentication service unavailable',
    )
  }
}

export const GET = handler
export const POST = handler
