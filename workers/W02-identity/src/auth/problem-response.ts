export type ProblemResponseInput = {
  code: string
  status: number
  detail?: string
  instance: string
  headers?: Record<string, string>
}

const TITLES: Record<string, string> = {
  VALIDATION_FAILED: 'Request validation failed',
  IDEMPOTENCY_KEY_REQUIRED: 'Idempotency key required',
  FORBIDDEN: 'Request not permitted',
  INVALID_ORIGIN: 'Request origin not permitted',
  CHALLENGE_REQUIRED: 'Additional verification required',
  REQUEST_TOO_LARGE: 'Request body too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  REGISTRATION_IN_PROGRESS: 'Registration is in progress',
  USERNAME_TAKEN: 'Username unavailable',
  REGISTRATION_UNAVAILABLE: 'Registration unavailable',
  REGISTRATION_OPERATION_CONFLICT: 'Registration operation conflict',
  CONSENT_CONFLICT: 'Consent conflict',
  IDEMPOTENCY_KEY_EXPIRED: 'Idempotency key expired',
  CONSENT_POLICY_VERSION_INVALID: 'Consent policy is no longer current',
  IDEMPOTENCY_KEY_REUSE_CONFLICT: 'Idempotency key conflict',
  RATE_LIMITED: 'Too many requests',
  SERVICE_UNAVAILABLE: 'Service temporarily unavailable',
  REGISTRATION_POLICY_UNAVAILABLE: 'Registration temporarily unavailable',
  REGISTRATION_FINGERPRINT_UNAVAILABLE: 'Registration temporarily unavailable',
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,79}$/
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504])

/** Build an RFC 9457 response without reflecting arbitrary exception data. */
export function createProblemResponse(input: ProblemResponseInput): Response {
  const code = SAFE_CODE.test(input.code) ? input.code : 'SERVICE_UNAVAILABLE'
  const status = Number.isInteger(input.status) && input.status >= 400 && input.status <= 599
    ? input.status
    : 500
  const title = TITLES[code] ?? 'Request could not be completed'
  const detail = typeof input.detail === 'string' && input.detail.length <= 240
    ? input.detail
    : undefined
  const instance = input.instance.startsWith('/') && !input.instance.startsWith('//')
    ? input.instance.split(/[?#]/, 1)[0]
    : '/'

  const headers = new Headers({
    'content-type': 'application/problem+json; charset=utf-8',
    'cache-control': 'no-store',
  })
  const retryAfter = input.headers?.['retry-after']
  if (retryAfter && /^\d{1,6}$/.test(retryAfter)) headers.set('retry-after', retryAfter)

  return new Response(JSON.stringify({
    type: `https://luckread.com/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    ...(detail ? { detail } : {}),
    instance,
    code,
    retryable: RETRYABLE_STATUSES.has(status) || code === 'REGISTRATION_IN_PROGRESS',
  }), { status, headers })
}
