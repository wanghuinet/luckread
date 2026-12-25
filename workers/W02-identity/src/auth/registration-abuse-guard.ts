import type { IdentityProviderEnv, RateLimitBinding } from './identity-provider-contract.js'

export type RegistrationRiskDecision = {
  decisionId: string
  policyVersion: string
  outcome: 'ALLOW' | 'DENY' | 'INDETERMINATE'
  reasonCodes: string[]
  expiresInSeconds: number
}

export class RegistrationAbuseGuardError extends Error {
  constructor(
    readonly reason: 'limited' | 'unavailable' | 'challenge',
    readonly decision: RegistrationRiskDecision,
  ) {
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
  /** Bound the Cloudflare Rate Limit binding call; an unresolved binding must not hang the Worker invocation. */
  rateLimitTimeoutMs?: number
}

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const EXPECTED_ACTION = 'auth_register'
const POLICY_VERSION = 'registration-abuse-2026-12-20.v1'
const DECISION_TTL_SECONDS = 900
const TOKEN_MAX_AGE_MS = 5 * 60 * 1000
const FUTURE_SKEW_MS = 30 * 1000
const RATE_LIMIT_TIMEOUT_MS = 1500
const TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
])

function createDecision(outcome: RegistrationRiskDecision['outcome'], reasonCodes: string[]): RegistrationRiskDecision {
  return {
    decisionId: crypto.randomUUID(),
    policyVersion: POLICY_VERSION,
    outcome,
    reasonCodes,
    expiresInSeconds: DECISION_TTL_SECONDS,
  }
}

function reject(reason: RegistrationAbuseGuardError['reason'], outcome: RegistrationRiskDecision['outcome'], reasonCode: string): never {
  throw new RegistrationAbuseGuardError(reason, createDecision(outcome, [reasonCode]))
}

function isTrustedHostname(hostname: unknown, environment: string, testMode: boolean): boolean {
  if (typeof hostname !== 'string') return false
  if (testMode) return hostname.toLowerCase() === 'example.com'
  const allowed = new Set([
    'luckread.com',
    'www.luckread.com',
    'mp.luckread.com',
    ...(environment === 'development' ? ['localhost', '127.0.0.1'] : []),
  ])
  return allowed.has(hostname.toLowerCase())
}

export function canonicalClientIp(ip: string): { family: 4 | 6; value: string; groups?: number[] } {
  const ipv4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number)
    if (octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      return { family: 4, value: octets.join('.') }
    }
    throw new Error('CLIENT_IP_INVALID')
  }

  const address = ip.toLowerCase()
  if (!address.includes(':') || !/^[0-9a-f:.]+$/.test(address)) throw new Error('CLIENT_IP_INVALID')
  let normalized = address
  const ipv4Tail = /(?:^|:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized)
  if (ipv4Tail) {
    const octets = ipv4Tail[1].split('.').map(Number)
    if (!octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      throw new Error('CLIENT_IP_INVALID')
    }
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    normalized = normalized.slice(0, -ipv4Tail[1].length) + high + ':' + low
  }

  const halves = normalized.split('::')
  if (halves.length > 2) throw new Error('CLIENT_IP_INVALID')
  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - left.length - right.length
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) {
    throw new Error('CLIENT_IP_INVALID')
  }
  const expanded = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left
  if (expanded.length !== 8 || expanded.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) {
    throw new Error('CLIENT_IP_INVALID')
  }
  const groups = expanded.map((part) => Number.parseInt(part, 16))
  return { family: 6, value: groups.map((part) => part.toString(16)).join(':'), groups }
}

function networkBucket(ip: string): string {
  const address = canonicalClientIp(ip)
  if (address.family === 4) {
    const octets = address.value.split('.')
    return 'ipv4:' + octets[0] + '.' + octets[1] + '.' + octets[2] + '.0/24'
  }
  return 'ipv6:' + address.groups!.slice(0, 4).map((part) => part.toString(16)).join(':') + '::/64'
}
async function hmacBytes(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)))
}

async function opaqueLimitKey(secret: string, dimension: string, value: string): Promise<string> {
  const digest = await hmacBytes(secret, 'registration:v1:' + dimension + ':' + value)
  const encoded = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return 'auth-register:v1:' + dimension + ':' + encoded
}

async function turnstileIdempotencyKey(secret: string, registrationKey: string, token: string): Promise<string> {
  const bytes = await hmacBytes(secret, 'turnstile:v1:' + registrationKey + ':' + token)
  const hex = Array.from(bytes.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0'))
  hex[6] = ((parseInt(hex[6], 16) & 0x0f) | 0x40).toString(16).padStart(2, '0')
  hex[8] = ((parseInt(hex[8], 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')
  const value = hex.join('')
  return value.slice(0, 8) + '-' + value.slice(8, 12) + '-' + value.slice(12, 16) + '-' + value.slice(16, 20) + '-' + value.slice(20)
}

async function consumeLimit(
  binding: RateLimitBinding,
  key: string,
  dimension: 'ip' | 'network' | 'email',
  timeoutMs: number,
): Promise<'allowed' | 'limited'> {
  console.info(JSON.stringify({ event: 'auth.registration.rate_limit.started', dimension }))
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      binding.limit({ key }),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('RATE_LIMIT_TIMEOUT')), timeoutMs)
      }),
    ])
    if (!result || typeof result.success !== 'boolean') throw new Error('RATE_LIMIT_RESULT_INVALID')
    console.info(JSON.stringify({ event: 'auth.registration.rate_limit.completed', dimension, allowed: result.success }))
    return result.success ? 'allowed' : 'limited'
  } catch (error) {
    console.error(JSON.stringify({
      event: 'auth.registration.rate_limit.failed',
      dimension,
      code: error instanceof Error && error.message === 'RATE_LIMIT_TIMEOUT'
        ? 'RATE_LIMIT_TIMEOUT'
        : 'RATE_LIMIT_ERROR',
    }))
    throw error
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
  }
}

function readTrustedClientIp(request: Request): string {
  const remoteIp = request.headers.get('cf-connecting-ip')?.trim() ?? ''
  if (!remoteIp || remoteIp.length > 64 || remoteIp.includes(',') || /\s/.test(remoteIp)) {
    throw new Error('CLIENT_IP_INVALID')
  }
  return remoteIp
}

function readEnvironment(env: IdentityProviderEnv): string {
  const environment = env.CLOUDFLARE_ENV?.trim().toLowerCase()
  if (environment !== 'development' && environment !== 'production') throw new Error('ENVIRONMENT_INVALID')
  return environment
}

export async function enforceRegistrationAbuseBudget(
  request: Request,
  env: IdentityProviderEnv,
  normalizedEmail: string,
  dependencies: Pick<GuardDependencies, 'rateLimitTimeoutMs'> = {},
): Promise<void> {
  const secret = env.REGISTRATION_FINGERPRINT_KEY_K1
  const limiter = env.AUTH_REGISTRATION_LIMITER
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32 || !limiter) {
    reject('unavailable', 'INDETERMINATE', 'POLICY_OR_RATE_LIMIT_SECRET_UNAVAILABLE')
  }

  let remoteIp: string
  try {
    readEnvironment(env)
    remoteIp = readTrustedClientIp(request)
    const registrationKey = request.headers.get('idempotency-key')?.trim() ?? ''
    if (!/^[\x21-\x7e]{1,255}$/.test(registrationKey)) throw new Error('IDEMPOTENCY_KEY_INVALID')
  } catch {
    reject('unavailable', 'INDETERMINATE', 'TRUSTED_INGRESS_METADATA_INVALID')
  }

  let keys: string[]
  try {
    keys = await Promise.all([
      opaqueLimitKey(secret, 'ip', canonicalClientIp(remoteIp).value),
      opaqueLimitKey(secret, 'network', networkBucket(remoteIp)),
      opaqueLimitKey(secret, 'email', normalizedEmail),
    ])
  } catch {
    reject('unavailable', 'INDETERMINATE', 'CLIENT_NETWORK_SIGNAL_INVALID')
  }
  const dimensions = ['ip', 'network', 'email'] as const
  for (const [index, key] of keys.entries()) {
    const dimension = dimensions[index] ?? 'ip'
    try {
      if (await consumeLimit(limiter, key, dimension, dependencies.rateLimitTimeoutMs ?? RATE_LIMIT_TIMEOUT_MS) === 'limited') {
        reject('limited', 'DENY', 'REGISTRATION_RATE_BUDGET_EXCEEDED')
      }
    } catch (error) {
      if (error instanceof RegistrationAbuseGuardError) throw error
      reject(
        'unavailable',
        'INDETERMINATE',
        error instanceof Error && error.message === 'RATE_LIMIT_TIMEOUT'
          ? 'REGISTRATION_RATE_LIMITER_TIMEOUT'
          : 'REGISTRATION_RATE_LIMITER_UNAVAILABLE',
      )
    }
  }
}

export async function verifyRegistrationChallenge(
  request: Request,
  env: IdentityProviderEnv,
  _normalizedEmail: string,
  dependencies: GuardDependencies = {},
): Promise<RegistrationRiskDecision> {
  const secret = env.REGISTRATION_FINGERPRINT_KEY_K1
  const turnstileSecret = env.TURNSTILE_SECRET_KEY
  const testMode = env.TURNSTILE_TEST_MODE?.trim().toLowerCase() === 'true'
  let environment: string
  let remoteIp: string
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32 ||
      typeof turnstileSecret !== 'string' || new TextEncoder().encode(turnstileSecret).byteLength < 32 ||
      (testMode && (env.CLOUDFLARE_ENV?.trim().toLowerCase() !== 'development' || !TEST_SECRET_KEYS.has(turnstileSecret)))) {
    reject('unavailable', 'INDETERMINATE', 'TURNSTILE_SECRET_UNAVAILABLE')
  }
  try {
    environment = readEnvironment(env)
    remoteIp = readTrustedClientIp(request)
  } catch {
    reject('unavailable', 'INDETERMINATE', 'TRUSTED_INGRESS_METADATA_INVALID')
  }
  const token = request.headers.get('x-captcha-response')?.trim() ?? ''
  const registrationKey = request.headers.get('idempotency-key')?.trim() ?? ''
  if (!token || token.length > 2048) reject('challenge', 'DENY', 'CHALLENGE_MISSING_OR_INVALID_SIZE')
  if (!/^[\x21-\x7e]{1,255}$/.test(registrationKey)) reject('challenge', 'DENY', 'IDEMPOTENCY_KEY_INVALID')

  const validationIdempotencyKey = await turnstileIdempotencyKey(secret, registrationKey, token)
  let response: Response
  let result: SiteverifyResponse
  try {
    response = await (dependencies.fetcher ?? fetch)(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: turnstileSecret, response: token, remoteip: canonicalClientIp(remoteIp).value, idempotency_key: validationIdempotencyKey }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error('SITEVERIFY_HTTP_ERROR')
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('SITEVERIFY_RESPONSE_INVALID')
    result = payload as SiteverifyResponse
  } catch {
    reject('unavailable', 'INDETERMINATE', 'TURNSTILE_SITEVERIFY_UNAVAILABLE')
  }

  const now = (dependencies.now ?? (() => new Date()))().getTime()
  const challengeAt = typeof result.challenge_ts === 'string' ? Date.parse(result.challenge_ts) : Number.NaN
  if (
    result.success !== true ||
    !isTrustedHostname(result.hostname, environment, testMode) ||
    (testMode ? result.action !== undefined : result.action !== EXPECTED_ACTION) ||
    !Number.isFinite(challengeAt) ||
    challengeAt > now + FUTURE_SKEW_MS ||
    now - challengeAt > TOKEN_MAX_AGE_MS
  ) {
    reject('challenge', 'DENY', 'TURNSTILE_CHALLENGE_REJECTED')
  }
  return createDecision('ALLOW', ['REGISTRATION_RATE_BUDGETS_PASSED', 'TURNSTILE_VERIFIED'])
}

export async function enforceRegistrationAbuseGuard(
  request: Request,
  env: IdentityProviderEnv,
  normalizedEmail: string,
  dependencies: GuardDependencies = {},
): Promise<RegistrationRiskDecision> {
  await enforceRegistrationAbuseBudget(request, env, normalizedEmail, dependencies)
  return verifyRegistrationChallenge(request, env, normalizedEmail, dependencies)
}
