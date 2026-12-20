export interface W02WebhookService {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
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
    body: request.body,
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
