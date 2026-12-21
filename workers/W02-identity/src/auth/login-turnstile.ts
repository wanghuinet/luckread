import type { IdentityProviderEnv } from './identity-provider-contract.js'
import { canonicalClientIp } from './registration-abuse-guard.js'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const EXPECTED_ACTION = 'auth_login'
const TOKEN_MAX_AGE_MS = 5 * 60 * 1000
const FUTURE_SKEW_MS = 30 * 1000
const TEST_SECRET_KEYS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
])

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

function trustedHostname(hostname: unknown, environment: string, testMode: boolean): boolean {
  if (typeof hostname !== 'string') return false
  if (testMode) return hostname.toLowerCase() === 'example.com'
  const allowed = new Set([
    'luckread.com',
    'www.luckread.com',
    'mp.luckread.com',
    'sso.luckread.com',
    ...(environment === 'development' ? ['localhost', '127.0.0.1'] : []),
  ])
  return allowed.has(hostname.toLowerCase())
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
  const environment = env.CLOUDFLARE_ENV?.trim().toLowerCase()
  const rawIp = headers.get('cf-connecting-ip') ?? ''
  const testMode = env.TURNSTILE_TEST_MODE?.trim().toLowerCase() === 'true'
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32 ||
      (environment !== 'development' && environment !== 'production') ||
      (testMode && (environment !== 'development' || !TEST_SECRET_KEYS.has(secret)))) {
    return { ok: false, reason: 'unavailable' }
  }

  let remoteIp: string
  try {
    remoteIp = canonicalClientIp(rawIp).value
  } catch {
    return { ok: false, reason: 'unavailable' }
  }

  try {
    // A fresh key per request prevents a replay from receiving a cached success.
    // This handler does not retry Siteverify after transport ambiguity.
    const idempotencyKey = crypto.randomUUID()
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
        !trustedHostname(result.hostname, environment, testMode) ||
        (testMode ? result.action !== undefined : result.action !== EXPECTED_ACTION) ||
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
