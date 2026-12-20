import type { IdentityProviderEnv, RateLimitBinding } from './identity-provider-contract.js'

export class RegistrationAbuseGuardError extends Error {
  constructor(readonly reason: 'limited' | 'unavailable' | 'challenge') {
    super(reason === 'limited' ? 'REGISTRATION_RATE_LIMITED' : reason === 'challenge' ? 'REGISTRATION_CHALLENGE_REQUIRED' : 'REGISTRATION_ABUSE_GUARD_UNAVAILABLE')
    this.name = 'RegistrationAbuseGuardError'
  }
}

type SiteverifyResponse = {
  success?: unknown
  hostname?: unknown
  action?: unknown
  challenge_ts?: unknown
}

type GuardDependencies = {
  fetcher?: typeof fetch
  now?: () => Date
}

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const EXPECTED_ACTION = 'auth_register'
const TOKEN_MAX_AGE_MS = 5 * 60 * 1000
const FUTURE_SKEW_MS = 30 * 1000

function isTrustedHostname(hostname: unknown, environment: string): boolean {
  if (typeof hostname !== 'string') return false
  const allowed = new Set([
    'luckread.com',
    'www.luckread.com',
    'mp.luckread.com',
    ...(environment === 'development' ? ['localhost', '127.0.0.1'] : []),
  ])
  return allowed.has(hostname.toLowerCase())
}

function networkBucket(ip: string): string {
  const ipv4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number)
    if (octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      return `ipv4:${octets[0]}.${octets[1]}.${octets[2]}.0/24`
    }
  }
  const address = ip.toLowerCase().split('%', 1)[0]
  if (!address.includes(':')) throw new RegistrationAbuseGuardError('unavailable')
  const halves = address.split('::')
  if (halves.length > 2) throw new RegistrationAbuseGuardError('unavailable')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  const expanded = halves.length === 2 ? [...left, ...Array(Math.max(0, missing)).fill('0'), ...right] : left
  if (expanded.length !== 8 || expanded.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) {
    throw new RegistrationAbuseGuardError('unavailable')
  }
  return `ipv6:${expanded.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':')}::/64`
}

async function hmacBytes(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)))
}

async function opaqueLimitKey(secret: string, dimension: string, value: string): Promise<string> {
  const digest = await hmacBytes(secret, `registration:v1:${dimension}:${value}`)
  const encoded = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `auth-register:v1:${dimension}:${encoded}`
}

async function turnstileIdempotencyKey(secret: string, registrationKey: string, token: string): Promise<string> {
  const bytes = await hmacBytes(secret, `turnstile:v1:${registrationKey}:${token}`)
  const hex = Array.from(bytes.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0'))
  hex[6] = ((parseInt(hex[6], 16) & 0x0f) | 0x40).toString(16).padStart(2, '0')
  hex[8] = ((parseInt(hex[8], 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')
  const value = hex.join('')
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}

async function consumeLimit(binding: RateLimitBinding, key: string): Promise<void> {
  let result: { success: boolean }
  try {
    result = await binding.limit({ key })
  } catch {
    throw new RegistrationAbuseGuardError('unavailable')
  }
  if (!result || typeof result.success !== 'boolean') throw new RegistrationAbuseGuardError('unavailable')
  if (!result.success) throw new RegistrationAbuseGuardError('limited')
}

/**
 * W02 registration anti-abuse gate. Uses only existing Cloudflare Rate Limiting
 * bindings and Turnstile Siteverify; no new store, queue, or identity authority.
 */
export async function enforceRegistrationAbuseGuard(
  request: Request,
  env: IdentityProviderEnv,
  normalizedEmail: string,
  dependencies: GuardDependencies = {},
): Promise<void> {
  const secret = env.REGISTRATION_FINGERPRINT_KEY_K1
  const turnstileSecret = env.TURNSTILE_SECRET_KEY
  const limiter = env.AUTH_SESSION_WRITE_LIMITER
  const environment = env.CLOUDFLARE_ENV?.trim().toLowerCase()
  if (
    typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32 ||
    typeof turnstileSecret !== 'string' || new TextEncoder().encode(turnstileSecret).byteLength < 32 ||
    !limiter ||
    (environment !== 'development' && environment !== 'production')
  ) throw new RegistrationAbuseGuardError('unavailable')

  const remoteIp = request.headers.get('cf-connecting-ip')?.trim() ?? ''
  if (!remoteIp || remoteIp.length > 64 || remoteIp.includes(',') || /\s/.test(remoteIp)) {
    throw new RegistrationAbuseGuardError('unavailable')
  }

  const token = request.headers.get('x-captcha-response')?.trim() ?? ''
  const registrationKey = request.headers.get('idempotency-key')?.trim() ?? ''
  if (!/^[\x21-\x7e]{1,255}$/.test(registrationKey)) throw new RegistrationAbuseGuardError('challenge')

  // Each dimension is independently keyed with a server-only HMAC. Raw IP and
  // email values never become Cloudflare rate-limit keys or log fields.
  const keys = await Promise.all([
    opaqueLimitKey(secret, 'ip', remoteIp.toLowerCase()),
    opaqueLimitKey(secret, 'network', networkBucket(remoteIp)),
    opaqueLimitKey(secret, 'email', normalizedEmail),
  ])
  for (const key of keys) await consumeLimit(limiter, key)
  if (!token || token.length > 2048) throw new RegistrationAbuseGuardError('challenge')

  const validationIdempotencyKey = await turnstileIdempotencyKey(secret, registrationKey, token)
  let response: Response
  let result: SiteverifyResponse
  try {
    response = await (dependencies.fetcher ?? fetch)(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: turnstileSecret, response: token, remoteip: remoteIp, idempotency_key: validationIdempotencyKey }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error('SITEVERIFY_HTTP_ERROR')
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('SITEVERIFY_RESPONSE_INVALID')
    result = payload as SiteverifyResponse
  } catch {
    throw new RegistrationAbuseGuardError('unavailable')
  }

  const now = (dependencies.now ?? (() => new Date()))().getTime()
  const challengeAt = typeof result.challenge_ts === 'string' ? Date.parse(result.challenge_ts) : Number.NaN
  if (
    result.success !== true ||
    !isTrustedHostname(result.hostname, environment) ||
    result.action !== EXPECTED_ACTION ||
    !Number.isFinite(challengeAt) ||
    challengeAt > now + FUTURE_SKEW_MS ||
    now - challengeAt > TOKEN_MAX_AGE_MS
  ) {
    throw new RegistrationAbuseGuardError('challenge')
  }
}
