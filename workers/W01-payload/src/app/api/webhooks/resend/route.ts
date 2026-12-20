import { getCloudflareContext } from '@opennextjs/cloudflare'
import { proxyResendWebhook, type W02WebhookService } from '@/auth/resend-webhook-proxy'

export async function POST(request: Request): Promise<Response> {
  try {
    const context = await getCloudflareContext({ async: true })
    const service = (context.env as unknown as { W02_AUTH?: W02WebhookService }).W02_AUTH
    if (!service) {
      return Response.json({ error: 'SERVICE_UNAVAILABLE' }, {
        status: 503,
        headers: { 'cache-control': 'no-store' },
      })
    }
    return await proxyResendWebhook(request, service)
  } catch {
    return Response.json({ error: 'SERVICE_UNAVAILABLE' }, {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    })
  }
}
