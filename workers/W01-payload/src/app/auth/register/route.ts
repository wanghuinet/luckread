import { getCloudflareContext } from '@opennextjs/cloudflare'
import { enforceAuthRateLimit, TrafficLimitError, rateLimitResponse } from '../../../auth/traffic-limit.js'
import { evaluateRegistrationIngressGate } from '../../../auth/registration-ingress-gate.js'

type W02RegistrationService = {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

const MAX_REGISTRATION_BODY_BYTES = 8192

const jsonError = (status: number, code: string, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message, details: {} } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  })

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return null
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_REGISTRATION_BODY_BYTES) {
        try { await reader.cancel() } catch { /* retain size rejection */ }
        throw new Error('REGISTRATION_BODY_TOO_LARGE')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/**
 * W01 is a public ingress adapter only. W02 owns validation, consent,
 * idempotency, risk decisions, identity materialization and durable state.
 */
export async function POST(request: Request): Promise<Response> {
  let context: Awaited<ReturnType<typeof getCloudflareContext>>
  try {
    context = await getCloudflareContext({ async: true })
  } catch {
    console.error(JSON.stringify({ event: 'auth.registration.w01_context_unavailable', code: 'W01_CONTEXT_UNAVAILABLE' }))
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }
  const env = context.env as unknown as {
    W02_AUTH?: W02RegistrationService
    REGISTRATION_INGRESS_MODE?: string
    REGISTRATION_INTERNAL_TEST_TOKEN?: string
  }
  const ingress = evaluateRegistrationIngressGate({
    mode: env.REGISTRATION_INGRESS_MODE,
    expectedToken: env.REGISTRATION_INTERNAL_TEST_TOKEN,
    suppliedToken: request.headers.get('x-luckread-internal-registration-token'),
  })
  if (ingress.allowed === false) {
    console.warn(JSON.stringify({ event: 'auth.registration.w01_ingress_denied', code: ingress.code, status: ingress.status }))
    return jsonError(ingress.status, ingress.code, 'Registration is not available')
  }

  try {
    await enforceAuthRateLimit(request, 'AUTH_REGISTER_LIMITER', [
      'ip:' + (request.headers.get('cf-connecting-ip')?.trim() || 'unknown'),
    ])
  } catch (error) {
    if (error instanceof TrafficLimitError) return rateLimitResponse(request)
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') {
    return jsonError(415, 'UNSUPPORTED_MEDIA_TYPE', 'application/json is required')
  }
  const idempotencyKey = request.headers.get('idempotency-key')?.trim() ?? ''
  if (!/^[\x21-\x7e]{1,255}$/.test(idempotencyKey)) {
    return jsonError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key is required')
  }

  let body: Uint8Array | null
  try {
    body = await readBoundedBody(request)
  } catch (error) {
    if (error instanceof Error && error.message === 'REGISTRATION_BODY_TOO_LARGE') {
      return jsonError(413, 'REQUEST_TOO_LARGE', 'Registration request is too large')
    }
    return jsonError(400, 'VALIDATION_FAILED', 'Invalid registration request')
  }
  if (!body) return jsonError(400, 'VALIDATION_FAILED', 'Invalid registration request')

  const service = env.W02_AUTH
  if (!service) {
    console.error(JSON.stringify({ event: 'auth.registration.w01_binding_missing', code: 'W02_AUTH_BINDING_MISSING' }))
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable')
  }

  // Forward only the inputs W02 needs. Never forward browser cookies,
  // Authorization, caller-supplied internal identity headers or arbitrary headers.
  const headers = new Headers({
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
    'x-luckread-caller': 'W01',
    'x-luckread-transport-version': '1.0',
  })
  for (const name of ['cf-connecting-ip', 'cf-ray', 'origin', 'referer', 'user-agent', 'x-captcha-response']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await service.fetch(new Request('https://luckread-w02.internal/internal/auth/registration/execute', {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(25_000),
    }))
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.registration.w01_upstream_transport_failed',
      code: 'W02_UPSTREAM_TRANSPORT_FAILED',
      errorName: error instanceof Error ? error.name : 'UNKNOWN',
      cfRay: request.headers.get('cf-ray') ?? undefined,
    }))
    return jsonError(503, 'SERVICE_UNAVAILABLE', 'Registration service unavailable', { 'retry-after': '5' })
  }
  if (upstream.status >= 400) {
    let upstreamCode = 'UNKNOWN'
    try {
      const payload = await upstream.clone().json() as { code?: unknown; error?: { code?: unknown } }
      const candidate = payload?.code ?? payload?.error?.code
      if (typeof candidate === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(candidate)) upstreamCode = candidate
    } catch { /* status-only diagnostic is sufficient */ }
    console.warn(JSON.stringify({
      event: 'auth.registration.w01_upstream_response',
      upstreamStatus: upstream.status,
      upstreamCode,
      cfRay: request.headers.get('cf-ray') ?? undefined,
    }))
  }

  const responseHeaders = new Headers({
    'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  const retryAfter = upstream.headers.get('retry-after')
  if (retryAfter && /^[0-9]{1,4}$/.test(retryAfter)) responseHeaders.set('retry-after', retryAfter)

  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: responseHeaders,
  })
}
