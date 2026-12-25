export interface ResendEmailEnv {
  RESEND_API_KEY?: string
  AUTH_EMAIL_FROM?: string
}

export type ResendEmailPurpose = 'email_verification' | 'password_reset' | 'registration_reminder'

/** Typed provider failure so durable background work retries only transient outcomes. */
export class ResendEmailDeliveryError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(code)
    this.name = 'ResendEmailDeliveryError'
  }
}

export type ResendEmailInput = {
  purpose: ResendEmailPurpose
  to: string
  subject: string
  text: string
  html: string
  /** Stable provider idempotency key for durable scheduled deliveries. */
  idempotencyKey?: string
}

/**
 * Derives a deterministic provider key from the exact lifecycle operation.
 * The raw recipient and token-bearing URL never leave this process as a key.
 * Re-invoking the same Better Auth callback for the same token is therefore
 * safe against duplicate provider acceptance within the provider key window.
 */
export async function deriveAuthEmailIdempotencyKey(
  purpose: 'email_verification' | 'password_reset',
  recipient: string,
  lifecycleUrl: string,
): Promise<string> {
  const material = purpose + ':' + recipient.trim().toLowerCase() + ':' + lifecycleUrl
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material)))
  const fingerprint = Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('')
  return 'luckread-' + purpose.replaceAll('_', '-') + '/' + fingerprint
}

const safeProviderField = (value: unknown): string | undefined => {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(value)) return undefined
  return value
}

/**
 * Shared Resend delivery path for Better Auth verification and password reset.
 * Logs only safe provider diagnostics; never log recipient addresses, message
 * content, verification URLs, or credentials. A 2xx response means the provider
 * accepted the message, not that it reached the recipient's inbox.
 */
export async function sendResendEmail(env: ResendEmailEnv, input: ResendEmailInput): Promise<void> {
  const apiKey = env.RESEND_API_KEY?.trim()
  const from = env.AUTH_EMAIL_FROM?.trim()
  const deliveryAttemptId = crypto.randomUUID()
  const diagnosticPrefix = input.purpose === 'email_verification'
    ? 'AUTH_EMAIL_DELIVERY'
    : input.purpose === 'registration_reminder'
      ? 'AUTH_REGISTRATION_REMINDER_DELIVERY'
      : 'AUTH_PASSWORD_RESET_DELIVERY'
  const eventPrefix = 'auth.' + input.purpose

  if (input.idempotencyKey !== undefined &&
      (input.idempotencyKey.length < 1 || input.idempotencyKey.length > 256 ||
       /[\r\n]/.test(input.idempotencyKey))) {
    throw new Error('AUTH_EMAIL_DELIVERY_IDEMPOTENCY_KEY_INVALID')
  }

  if (!apiKey || !from) {
    console.error(JSON.stringify({
      event: eventPrefix + '.delivery_unconfigured',
      diagnosticCode: diagnosticPrefix + '_UNCONFIGURED',
      deliveryAttemptId,
    }))
    throw new ResendEmailDeliveryError(diagnosticPrefix + '_UNCONFIGURED', false)
  }

  let response: Response
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + apiKey,
        'content-type': 'application/json',
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        text: input.text,
        html: input.html,
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    console.error(JSON.stringify({
      event: eventPrefix + '.delivery_failure',
      diagnosticCode: diagnosticPrefix + (timedOut ? '_TIMEOUT' : '_NETWORK_FAILURE'),
      deliveryAttemptId,
      errorName: error instanceof Error ? error.name : typeof error,
    }))
    throw new ResendEmailDeliveryError(diagnosticPrefix + (timedOut ? '_TIMEOUT' : '_NETWORK_FAILURE'), true)
  }

  let providerPayload: unknown = null
  try {
    providerPayload = await response.json()
  } catch {
    // Some upstream/proxy failures return non-JSON bodies; status remains useful.
  }
  const providerRecord = providerPayload && typeof providerPayload === 'object'
    ? providerPayload as Record<string, unknown>
    : {}

  if (!response.ok) {
    console.error(JSON.stringify({
      event: eventPrefix + '.delivery_failure',
      diagnosticCode: diagnosticPrefix + '_REJECTED',
      deliveryAttemptId,
      status: response.status,
      providerErrorName: safeProviderField(providerRecord.name) ?? null,
      providerErrorCode: safeProviderField(providerRecord.statusCode)
        ?? safeProviderField(providerRecord.code)
        ?? null,
    }))
    throw new ResendEmailDeliveryError(diagnosticPrefix + '_REJECTED', response.status === 408 || response.status === 429 || response.status >= 500, response.status)
  }

  console.info(JSON.stringify({
    event: eventPrefix + '.delivery_accepted',
    diagnosticCode: diagnosticPrefix + '_ACCEPTED',
    deliveryAttemptId,
    status: response.status,
    providerMessageId: safeProviderField(providerRecord.id) ?? null,
  }))
}
