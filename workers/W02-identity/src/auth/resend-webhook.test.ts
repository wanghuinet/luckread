import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleResendWebhookRequest, verifyResendWebhookSignature } from './resend-webhook.js'

const now = 1_797_800_000_000
const secretBytes = new TextEncoder().encode('resend-webhook-signing-secret-test')
const signingSecret = 'whsec_' + btoa(String.fromCharCode(...secretBytes))
const eventId = 'msg_test_123'
const payload = JSON.stringify({
  type: 'suppression.added',
  created_at: new Date(now).toISOString(),
  data: { email: 'reader@example.com', origin: 'complaint' },
})

async function signedHeaders(body = payload, timestamp = String(Math.floor(now / 1000))) {
  const key = await crypto.subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC', key, new TextEncoder().encode(eventId + '.' + timestamp + '.' + body),
  ))
  const signature = btoa(String.fromCharCode(...digest))
  return new Headers({
    'svix-id': eventId,
    'svix-timestamp': timestamp,
    'svix-signature': 'v1,' + signature,
    'content-type': 'application/json',
  })
}

afterEach(() => vi.restoreAllMocks())

describe('Resend webhook signature and privacy boundary', () => {
  it('accepts a valid Svix signature over the exact raw body', async () => {
    const headers = await signedHeaders()
    await expect(verifyResendWebhookSignature(payload, headers, signingSecret, now)).resolves.toBe(true)
  })

  it('rejects altered payloads, invalid signatures and stale timestamps', async () => {
    const headers = await signedHeaders()
    await expect(verifyResendWebhookSignature(payload + ' ', headers, signingSecret, now)).resolves.toBe(false)
    await expect(verifyResendWebhookSignature(payload, headers, signingSecret, now + 301_000)).resolves.toBe(false)
    const badHeaders = new Headers(headers)
    badHeaders.set('svix-signature', 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
    await expect(verifyResendWebhookSignature(payload, badHeaders, signingSecret, now)).resolves.toBe(false)
  })

  it('fails closed when the signing secret is missing or malformed', async () => {
    const headers = await signedHeaders()
    await expect(verifyResendWebhookSignature(payload, headers, '', now)).resolves.toBe(false)
    await expect(verifyResendWebhookSignature(payload, headers, 'whsec_not-base64!', now)).resolves.toBe(false)
  })

  it('acknowledges a verified suppression event without logging recipient PII', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const headers = await signedHeaders()
    const response = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', headers, body: payload }),
      signingSecret,
      { now: () => now },
    )
    expect(response.status).toBe(200)
    const log = info.mock.calls.flat().join(' ')
    expect(log).toContain('w02.email.suppression.provider_event')
    expect(log).toContain('suppression.added')
    expect(log).toContain(eventId)
    expect(log).not.toContain('reader@example.com')
  })

  it('records verified delivery events without exposing recipient addresses', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const body = JSON.stringify({ type: 'email.delivered', data: { to: ['reader@example.com'] } })
    const headers = await signedHeaders(body)
    const response = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', headers, body }),
      signingSecret,
      { now: () => now },
    )

    expect(response.status).toBe(200)
    const log = info.mock.calls.flat().join(' ')
    expect(log).toContain('w02.email.delivery.provider_event')
    expect(log).toContain('email.delivered')
    expect(log).toContain(eventId)
    expect(log).not.toContain('reader@example.com')
  })

  it('acknowledges unknown signed event types without logging provider payload data', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const body = JSON.stringify({
      type: 'email.opened',
      data: { to: ['reader@example.com'], custom: 'private-value' },
    })
    const headers = await signedHeaders(body)
    const response = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', headers, body }),
      signingSecret,
      { now: () => now },
    )

    expect(response.status).toBe(200)
    expect(info).not.toHaveBeenCalled()
  })

  it('accepts provider webhook redelivery as telemetry-only and creates no durable side effects', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const body = JSON.stringify({ type: 'email.delivered', data: { email: 'reader@example.com' } })
    const headers = await signedHeaders(body)
    const request = () => new Request(
      'https://luckread-w02.internal/webhooks/resend',
      { method: 'POST', headers: new Headers(headers), body },
    )

    const first = await handleResendWebhookRequest(request(), signingSecret, { now: () => now })
    const redelivery = await handleResendWebhookRequest(request(), signingSecret, { now: () => now })

    expect(first.status).toBe(200)
    expect(redelivery.status).toBe(200)
    expect(info).toHaveBeenCalledTimes(2)
    expect(info.mock.calls.flat().join(' ')).not.toContain('reader@example.com')
  })

  it('rejects malformed suppression recipients and never acknowledges them', async () => {
    const body = JSON.stringify({ type: 'email.bounced', data: { to: ['not-an-email'] } })
    const headers = await signedHeaders(body)
    const response = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', headers, body }),
      signingSecret,
      { now: () => now },
    )
    expect(response.status).toBe(400)
  })

  it('rejects missing signature, oversized payloads and unconfigured secrets', async () => {
    const missing = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', body: payload }),
      signingSecret,
      { now: () => now },
    )
    expect(missing.status).toBe(400)
    const unconfigured = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', { method: 'POST', body: payload }),
      undefined,
      { now: () => now },
    )
    expect(unconfigured.status).toBe(503)
    const oversized = await handleResendWebhookRequest(
      new Request('https://luckread-w02.internal/webhooks/resend', {
        method: 'POST',
        headers: await signedHeaders(),
        body: 'x'.repeat(32 * 1024 + 1),
      }),
      signingSecret,
      { now: () => now },
    )
    expect(oversized.status).toBe(413)
  })
})
