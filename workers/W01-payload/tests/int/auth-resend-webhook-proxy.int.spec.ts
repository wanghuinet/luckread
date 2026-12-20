// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { proxyResendWebhook } from '../../src/auth/resend-webhook-proxy.js'

describe('W01 Resend webhook ingress proxy', () => {
  it('forwards the raw body and Svix signature headers to W02 without interpreting them', async () => {
    const service = {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const upstream = input as Request
        expect(new URL(upstream.url).hostname).toBe('luckread-w02.internal')
        expect(new URL(upstream.url).pathname).toBe('/webhooks/resend')
        expect(upstream.headers.get('svix-id')).toBe('msg_123')
        expect(upstream.headers.get('svix-timestamp')).toBe('1797800000')
        expect(upstream.headers.get('svix-signature')).toBe('v1,signature')
        expect(upstream.headers.get('host')).toBeNull()
        expect(await upstream.text()).toBe('{"type":"suppression.added"}')
        return Response.json({ received: true }, { status: 200 })
      }),
    }
    const response = await proxyResendWebhook(new Request('https://api.luckread.com/webhooks/resend', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'svix-id': 'msg_123',
        'svix-timestamp': '1797800000',
        'svix-signature': 'v1,signature',
      },
      body: '{"type":"suppression.added"}',
    }), service)
    expect(response.status).toBe(200)
    expect(service.fetch).toHaveBeenCalledOnce()
  })

  it('rejects oversized bodies before forwarding to W02', async () => {
    const service = { fetch: vi.fn() }
    const response = await proxyResendWebhook(new Request('https://api.luckread.com/webhooks/resend', {
      method: 'POST', body: 'x'.repeat(32 * 1024 + 1),
    }), service)
    expect(response.status).toBe(413)
    expect(service.fetch).not.toHaveBeenCalled()
  })

  it('does not invoke W02 for non-POST requests', async () => {
    const service = { fetch: vi.fn() }
    const response = await proxyResendWebhook(new Request('https://api.luckread.com/webhooks/resend'), service)
    expect(response.status).toBe(405)
    expect(service.fetch).not.toHaveBeenCalled()
  })
})
