import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveAuthEmailIdempotencyKey, ResendEmailDeliveryError, sendResendEmail } from './resend-email.js'

const fetchMock = vi.fn<typeof fetch>()

const configuredEnv = {
  RESEND_API_KEY: 're_test_secret_do_not_log',
  AUTH_EMAIL_FROM: 'noreply@good.luckread.com',
}

const verificationInput = {
  purpose: 'email_verification' as const,
  to: 'reader@example.com',
  subject: 'Verify your LuckRead email',
  text: 'Open https://luckread.test/verify?token=verification-secret',
  html: '<a href="https://luckread.test/verify?token=verification-secret">Verify</a>',
}

describe('auth email idempotency keys', () => {
  it('is stable for the same lifecycle token and does not expose recipient or token material', async () => {
    const url = 'https://luckread.test/verify?token=high-entropy-secret'
    const first = await deriveAuthEmailIdempotencyKey('email_verification', 'Reader@example.com', url)
    const second = await deriveAuthEmailIdempotencyKey('email_verification', ' reader@example.com ', url)
    expect(first).toBe(second)
    expect(first.startsWith('luckread-email-verification/')).toBe(true)
    expect(first.slice('luckread-email-verification/'.length)).toMatch(/^[a-f0-9]{64}$/)
    expect(first).not.toContain('reader@example.com')
    expect(first).not.toContain('high-entropy-secret')
    await expect(deriveAuthEmailIdempotencyKey('password_reset', 'reader@example.com', url))
      .resolves.not.toBe(first)
  })
})

describe('shared Resend delivery helper', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('records provider acceptance and message ID without logging PII or secrets', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 're_message_123' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))

    await expect(sendResendEmail(configuredEnv, verificationInput)).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledWith('https://api.resend.com/emails', expect.objectContaining({
      method: 'POST',
      signal: expect.any(AbortSignal),
    }))
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.headers).toMatchObject({ authorization: 'Bearer re_test_secret_do_not_log' })
    const payload = JSON.parse(String(init?.body)) as { to?: string[]; from?: string }
    expect(payload.to).toEqual(['reader@example.com'])
    expect(payload.from).toBe('noreply@good.luckread.com')

    const log = info.mock.calls.flat().join(' ')
    expect(log).toContain('AUTH_EMAIL_DELIVERY_ACCEPTED')
    expect(log).toContain('re_message_123')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('re_test_secret_do_not_log')
    expect(log).not.toContain('verification-secret')
  })

  it('sends a stable provider idempotency key for scheduled reminder deliveries', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 're_reminder_123' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))
    await sendResendEmail(configuredEnv, {
      ...verificationInput,
      purpose: 'registration_reminder',
      idempotencyKey: 'luckread-registration-reminder/action-123/' + 'a'.repeat(64),
    })
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.headers).toMatchObject({
      authorization: 'Bearer re_test_secret_do_not_log',
      'Idempotency-Key': 'luckread-registration-reminder/action-123/' + 'a'.repeat(64),
    })
  })

  it('rejects malformed provider idempotency keys before making a request', async () => {
    await expect(sendResendEmail(configuredEnv, {
      ...verificationInput,
      purpose: 'registration_reminder',
      idempotencyKey: 'bad\nkey',
    })).rejects.toThrow('AUTH_EMAIL_DELIVERY_IDEMPOTENCY_KEY_INVALID')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('logs a safe rejection diagnostic and propagates a generic internal error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      name: 'validation_error',
      statusCode: 422,
      message: 'invalid recipient reader@example.com token verification-secret',
    }), {
      status: 422,
      headers: { 'content-type': 'application/json' },
    }))

    await expect(sendResendEmail(configuredEnv, verificationInput))
      .rejects.toMatchObject({ code: 'AUTH_EMAIL_DELIVERY_REJECTED', retryable: false, status: 422 })

    const log = error.mock.calls.flat().join(' ')
    expect(log).toContain('AUTH_EMAIL_DELIVERY_REJECTED')
    expect(log).toContain('422')
    expect(log).toContain('validation_error')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('verification-secret')
    expect(log).not.toContain('re_test_secret_do_not_log')
  })

  it.each([429, 500, 503])('records provider HTTP failure status %s without exposing response content', async (status) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(new Response(
      JSON.stringify({ name: 'rate_limit_error', message: 'reader@example.com token=private-value' }),
      { status, headers: { 'content-type': 'application/json' } },
    ))

    await expect(sendResendEmail(configuredEnv, verificationInput))
      .rejects.toMatchObject({
        code: 'AUTH_EMAIL_DELIVERY_REJECTED',
        retryable: status === 429 || status >= 500,
        status,
      })

    const log = error.mock.calls.flat().join(' ')
    expect(log).toContain(String(status))
    expect(log).toContain('rate_limit_error')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('private-value')
    expect(log).not.toContain('re_test_secret_do_not_log')
  })

  it('handles a non-JSON provider failure without logging the response body', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(new Response(
      'upstream proxy exposed reader@example.com token=private-value',
      { status: 502 },
    ))

    await expect(sendResendEmail(configuredEnv, verificationInput))
      .rejects.toThrow('AUTH_EMAIL_DELIVERY_REJECTED')

    const log = error.mock.calls.flat().join(' ')
    expect(log).toContain('502')
    expect(log).toContain('AUTH_EMAIL_DELIVERY_REJECTED')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('private-value')
    expect(log).not.toContain('upstream proxy')
  })

  it('classifies provider timeout separately and does not log request data', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timeout reader@example.com token=private-value'), {
      name: 'TimeoutError',
    }))

    await expect(sendResendEmail(configuredEnv, verificationInput))
      .rejects.toMatchObject({ code: 'AUTH_EMAIL_DELIVERY_TIMEOUT', retryable: true })

    const log = error.mock.calls.flat().join(' ')
    expect(log).toContain('AUTH_EMAIL_DELIVERY_TIMEOUT')
    expect(log).toContain('TimeoutError')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('private-value')
    expect(log).not.toContain('re_test_secret_do_not_log')
  })

  it('diagnoses network failure without logging request data', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(new Error('network failure for reader@example.com'))

    await expect(sendResendEmail(configuredEnv, verificationInput))
      .rejects.toMatchObject({ code: 'AUTH_EMAIL_DELIVERY_NETWORK_FAILURE', retryable: true })

    const log = error.mock.calls.flat().join(' ')
    expect(log).toContain('AUTH_EMAIL_DELIVERY_NETWORK_FAILURE')
    expect(log).not.toContain('reader@example.com')
    expect(log).not.toContain('re_test_secret_do_not_log')
  })

  it('fails immediately when delivery credentials are missing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(sendResendEmail({}, verificationInput))
      .rejects.toMatchObject({ code: 'AUTH_EMAIL_DELIVERY_UNCONFIGURED', retryable: false })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(error.mock.calls.flat().join(' ')).toContain('AUTH_EMAIL_DELIVERY_UNCONFIGURED')
  })
})
