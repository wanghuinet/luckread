export interface W02WebhookService {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}

const MAX_BODY_BYTES = 32 * 1024

async function readBoundedBody(request: Request): Promise<Uint8Array | null> {
  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const length = Number(declaredLength)
    if (!Number.isSafeInteger(length) || length < 0 || length > MAX_BODY_BYTES) return null
  }
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        try { await reader.cancel() } catch { /* preserve size rejection */ }
        return null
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

/** W01 forwards the provider's raw signed payload; all trust decisions stay in W02. */
export async function proxyResendWebhook(
  request: Request,
  service: W02WebhookService,
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'METHOD_NOT_ALLOWED' }, {
      status: 405,
      headers: { 'cache-control': 'no-store' },
    })
  }

  const body = await readBoundedBody(request)
  if (!body) {
    return Response.json({ error: 'PAYLOAD_TOO_LARGE' }, {
      status: 413,
      headers: { 'cache-control': 'no-store' },
    })
  }

  const upstreamUrl = new URL(request.url)
  upstreamUrl.protocol = 'https:'
  upstreamUrl.hostname = 'luckread-w02.internal'
  upstreamUrl.pathname = '/webhooks/resend'
  upstreamUrl.search = ''

  const headers = new Headers(request.headers)
  headers.delete('host')
  headers.delete('content-length')

  const upstream = await service.fetch(new Request(upstreamUrl.toString(), {
    method: 'POST',
    headers,
    body,
    redirect: 'manual',
  }))
  const responseHeaders = new Headers(upstream.headers)
  responseHeaders.set('cache-control', 'no-store')
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  })
}
