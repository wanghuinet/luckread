import type { IdentityProviderEnv } from './identity-provider-contract.js'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const EXPECTED_ACTION = 'auth_login'
const TOKEN_MAX_AGE_MS = 5 * 60 * 1000
const FUTURE_SKEW_MS = 30 * 1000

export type LoginChallengeResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'rejected' | 'unavailable' }

type SiteverifyResponse = {
  success?: unknown
  hostname?: unknown
  action?: unknown
  challenge_ts?: unknown
}

type Dependencies = {
  fetcher?: typeof fetch
  now?: () => Date
}

function trustedHostname(hostname: unknown, environment: string): boolean {
  if (typeof hostname !== 'string') return false
  const allowed = new Set([
    'luckread.com',
    'www.luckread.com',
    'mp.luckread.com',
    'sso.luckread.com',
    ...(environment === 'development' ? ['localhost', '127.0.0.1'] : []),
  ])
  return allowed.has(hostname.toLowerCase())
}

function canonicalClientIp(value: string): string {
  const ip = value.trim()
  if (!ip || ip.length > 64 || ip.includes(',') || /\\s/.test(ip) || ip.includes('%')) {
    throw new Error('LOGIN_CHALLENGE_CLIENT_IP_INVALID')
  }
  // Siteverify accepts the canonical address; URL/inet parsing is intentionally
  // delegated to the platform's URL parser only for syntax rejection here.
  if (!/^[0-9a-fA-F:.]+$/.test(ip)) throw new Error('LOGIN_CHALLENGE_CLIENT_IP_INVALID')
  return ip.toLowerCase()
}

async function siteverifyIdempotencyKey(secret: string, token: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode('luckread:w02:login-turnstile:v1:' + token),
  ))
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0'))
  hex[6] = ((Number.parseInt(hex[6], 16) & 0x0f) | 0x40).toString(16).padStart(2, '0')
  hex[8] = ((Number.parseInt(hex[8], 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')
  const value = hex.join('')
  return value.slice(0, 8) + '-' + value.slice(8, 12) + '-' + value.slice(12, 16) + '-' + value.slice(16, 20) + '-' + value.slice(20)
}

/** Server-side login-only Turnstile verification. Never logs or returns token material. */
export async function verifyLoginTurnstile(
  headers: Headers,
  env: IdentityProviderEnv,
  dependencies: Dependencies = {},
): Promise<LoginChallengeResult> {
  const token = headers.get('x-captcha-response')?.trim() ?? ''
  if (!token || token.length > 2048) return { ok: false, reason: 'missing' }

  const secret = env.TURNSTILE_SECRET_KEY
  const hmacSecret = env.REGISTRATION_FINGERPRINT_KEY_K1
  const environment = env.CLOUDFLARE_ENV?.trim().toLowerCase()
  const rawIp = headers.get('cf-connecting-ip') ?? ''
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32 ||
      typeof hmacSecret !== 'string' || new TextEncoder().encode(hmacSecret).byteLength < 32 ||
      (environment !== 'development' && environment !== 'production')) {
    return { ok: false, reason: 'unavailable' }
  }

  let remoteIp: string
  try {
    remoteIp = canonicalClientIp(rawIp)
  } catch {
    return { ok: false, reason: 'unavailable' }
  }

  try {
    const idempotencyKey = await siteverifyIdempotencyKey(hmacSecret, token)
    const response = await (dependencies.fetcher ?? fetch)(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        secret,
        response: token,
        remoteip: remoteIp,
        idempotency_key: idempotencyKey,
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return { ok: false, reason: 'unavailable' }
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { ok: false, reason: 'unavailable' }
    }
    const result = payload as SiteverifyResponse
    const now = (dependencies.now ?? (() => new Date()))().getTime()
    const challengeAt = typeof result.challenge_ts === 'string' ? Date.parse(result.challenge_ts) : Number.NaN
    if (result.success !== true ||
        !trustedHostname(result.hostname, environment) ||
        result.action !== EXPECTED_ACTION ||
        !Number.isFinite(challengeAt) ||
        challengeAt > now + FUTURE_SKEW_MS ||
        now - challengeAt > TOKEN_MAX_AGE_MS) {
      return { ok: false, reason: 'rejected' }
    }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
}
