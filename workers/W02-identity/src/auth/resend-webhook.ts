type ResendWebhookEvent = {
  type?: unknown
  data?: unknown
}

type WebhookDependencies = {
  now?: () => number
}

const MAX_BODY_BYTES = 32 * 1024
const MAX_TIMESTAMP_SKEW_SECONDS = 5 * 60
const SUPPRESSION_EVENTS = new Set([
  'email.bounced',
  'email.complained',
  'email.suppressed',
  'suppression.added',
  'suppression.removed',
])
const DELIVERY_EVENTS = new Set([
  ...SUPPRESSION_EVENTS,
  'email.sent',
  'email.delivered',
  'email.delivery_delayed',
  'email.failed',
])

function decodeSigningSecret(value: string): Uint8Array | null {
  if (!value.startsWith('whsec_') || value.length > 512) return null
  try {
    const binary = atob(value.slice(6))
    if (binary.length < 16 || binary.length > 256) return null
    return Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    return null
  }
}

function encodeBase64(value: Uint8Array): string {
  let binary = ''
  for (const byte of value) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let mismatch = 0
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return mismatch === 0
}

export async function verifyResendWebhookSignature(
  payload: string,
  headers: Headers,
  signingSecret: string,
  now = Date.now(),
): Promise<boolean> {
  const messageId = headers.get('svix-id')?.trim() ?? ''
  const timestampText = headers.get('svix-timestamp')?.trim() ?? ''
  const signatures = headers.get('svix-signature')?.trim() ?? ''
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(messageId) || !/^[0-9]{1,12}$/.test(timestampText)) return false

  const timestamp = Number(timestampText)
  if (!Number.isSafeInteger(timestamp) ||
      Math.abs(Math.floor(now / 1000) - timestamp) > MAX_TIMESTAMP_SKEW_SECONDS) return false

  const keyBytes = decodeSigningSecret(signingSecret)
  if (!keyBytes || !signatures || signatures.length > 2048) return false

  const keyMaterial = new ArrayBuffer(keyBytes.byteLength)
  new Uint8Array(keyMaterial).set(keyBytes)
  const key = await crypto.subtle.importKey('raw', keyMaterial, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(messageId + '.' + timestampText + '.' + payload),
  ))
  const expected = encodeBase64(digest)
  return signatures.split(/\s+/).some((part) => {
    if (!part.startsWith('v1,')) return false
    return constantTimeEqual(part.slice(3), expected)
  })
}

function countRecipients(data: Record<string, unknown>): number | null {
  if (Array.isArray(data.to)) {
    if (data.to.length > 50 || data.to.some((item) =>
      typeof item !== 'string' || item.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.trim())
    )) return null
    return data.to.length
  }
  if (typeof data.email === 'string' &&
      data.email.length <= 254 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) return 1
  return 0
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/**
 * Receives Resend delivery/suppression notifications. Resend itself owns the
 * suppression list and automatically skips hard-bounced/complained recipients;
 * this endpoint records only privacy-safe operational telemetry, never addresses.
 */
export async function handleResendWebhookRequest(
  request: Request,
  signingSecret: string | undefined,
  dependencies: WebhookDependencies = {},
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'METHOD_NOT_ALLOWED' }, 405)
  if (!signingSecret?.trim()) return json({ error: 'WEBHOOK_NOT_CONFIGURED' }, 503)

  const declaredLength = request.headers.get('content-length')
  if (declaredLength !== null) {
    const length = Number(declaredLength)
    if (!Number.isSafeInteger(length) || length < 0) return json({ error: 'INVALID_CONTENT_LENGTH' }, 400)
    if (length > MAX_BODY_BYTES) return json({ error: 'PAYLOAD_TOO_LARGE' }, 413)
  }

  let payload: string
  try {
    const bytes = new Uint8Array(await request.arrayBuffer())
    if (bytes.byteLength > MAX_BODY_BYTES) return json({ error: 'PAYLOAD_TOO_LARGE' }, 413)
    payload = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return json({ error: 'INVALID_PAYLOAD' }, 400)
  }

  let validSignature = false
  try {
    validSignature = await verifyResendWebhookSignature(
      payload,
      request.headers,
      signingSecret,
      (dependencies.now ?? Date.now)(),
    )
  } catch {
    validSignature = false
  }
  if (!validSignature) return json({ error: 'INVALID_SIGNATURE' }, 400)

  let event: ResendWebhookEvent
  try {
    const parsed: unknown = JSON.parse(payload)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json({ error: 'INVALID_EVENT' }, 400)
    }
    event = parsed as ResendWebhookEvent
  } catch {
    return json({ error: 'INVALID_EVENT' }, 400)
  }

  if (typeof event.type !== 'string' || !event.data ||
      typeof event.data !== 'object' || Array.isArray(event.data)) {
    return json({ error: 'INVALID_EVENT' }, 400)
  }
  if (!DELIVERY_EVENTS.has(event.type)) return json({ received: true }, 200)

  const data = event.data as Record<string, unknown>
  const recipientCount = countRecipients(data)
  if (recipientCount === null || (SUPPRESSION_EVENTS.has(event.type) && recipientCount < 1)) {
    return json({ error: 'INVALID_EVENT_RECIPIENTS' }, 400)
  }

  const eventId = request.headers.get('svix-id')!
  const eventName = SUPPRESSION_EVENTS.has(event.type)
    ? 'w02.email.suppression.provider_event'
    : 'w02.email.delivery.provider_event'
  console.info(JSON.stringify({
    event: eventName,
    provider: 'resend',
    eventType: event.type,
    deliveryEventId: eventId,
    recipientCount,
  }))
  return json({ received: true }, 200)
}
