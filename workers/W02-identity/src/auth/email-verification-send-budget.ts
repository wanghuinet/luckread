import type { IdentityProviderEnv } from './identity-provider-contract.js'
import { consumeEmailVerificationSendBudget } from '../neon/email-verification-send-budget-postgres.js'

type BudgetPool = Parameters<typeof consumeEmailVerificationSendBudget>[0]

type VerificationBody = { email?: unknown }

export type EmailVerificationSendBudgetResult =
  | { applicable: false }
  | { applicable: true; allowed: boolean }

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function consumeEdgeBudget(
  env: IdentityProviderEnv,
  key: string,
): Promise<boolean> {
  const limiter = env.AUTH_REGISTRATION_LIMITER
  if (!limiter) throw new Error('EMAIL_VERIFICATION_RATE_LIMITER_UNAVAILABLE')
  const result = await limiter.limit({ key })
  if (!result || typeof result.success !== 'boolean') {
    throw new Error('EMAIL_VERIFICATION_RATE_LIMIT_RESULT_INVALID')
  }
  return result.success
}

/**
 * W02 is the final authority for verification-email spend controls. W01 still
 * applies its existing IP edge limit; W02 adds keyed IP and recipient-email edge budgets
 * and a durable per-email cooldown/hour/day cap before Better Auth sends mail.
 */
export async function enforceEmailVerificationSendBudget(
  request: Request,
  env: IdentityProviderEnv,
  pool: BudgetPool,
): Promise<EmailVerificationSendBudgetResult> {
  let body: VerificationBody
  try {
    const parsed: unknown = await request.clone().json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { applicable: false }
    body = parsed as VerificationBody
  } catch {
    return { applicable: false }
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (
    !email || email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) return { applicable: false }

  const EMAIL_VERIFICATION_BUDGET_POLICY_VERSION = 'email-verification-send-2026-12-20.v1'

const secret = env.REGISTRATION_FINGERPRINT_KEY_K1
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error('EMAIL_VERIFICATION_BUDGET_SECRET_UNAVAILABLE')
  }

  const clientIp = request.headers.get('cf-connecting-ip')?.trim() ?? ''
  if (!clientIp || clientIp.length > 64 || clientIp.includes(',') || /\s/.test(clientIp)) {
    throw new Error('EMAIL_VERIFICATION_TRUSTED_CLIENT_IP_UNAVAILABLE')
  }

  const emailDigest = await hmacHex(secret, 'email-verification:v1:email:' + email)
  const ipDigest = await hmacHex(secret, 'email-verification:v1:ip:' + clientIp.toLowerCase())
  // Separate opaque keys prevent one recipient from exhausting a shared client-IP
  // budget, while also constraining distributed resend attempts against one address.
  const edgeKeys = [
    'auth-email-verification:v1:ip:' + ipDigest,
    'auth-email-verification:v1:email:' + emailDigest,
  ]
  for (const key of edgeKeys) {
    if (!(await consumeEdgeBudget(env, key))) return { applicable: true, allowed: false }
  }

  const allowed = await consumeEmailVerificationSendBudget(
    pool,
    'hmac-sha256:k1:' + emailDigest,
    EMAIL_VERIFICATION_BUDGET_POLICY_VERSION,
  )
  return { applicable: true, allowed }
}


/**
 * Scheduled reminders share the recipient-scoped W02 edge and durable budgets.
 * They have no end-user IP address, so they consume only the existing keyed
 * recipient limiter rather than fabricating a client-IP budget identity.
 */
export async function enforceScheduledEmailVerificationSendBudget(
  emailInput: string,
  env: IdentityProviderEnv,
  pool: BudgetPool,
): Promise<EmailVerificationSendBudgetResult> {
  const email = typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : ''
  if (!email || email.length > 254 || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  }

  const secret = env.REGISTRATION_FINGERPRINT_KEY_K1
  if (typeof secret !== 'string' || new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error('EMAIL_VERIFICATION_BUDGET_SECRET_UNAVAILABLE')
  }
  const limiter = env.AUTH_REGISTRATION_LIMITER
  if (!limiter) throw new Error('EMAIL_VERIFICATION_RATE_LIMITER_UNAVAILABLE')

  const emailDigest = await hmacHex(secret, 'email-verification:v1:email:' + email)
  const edge = await limiter.limit({ key: 'auth-email-verification:v1:email:' + emailDigest })
  if (!edge || typeof edge.success !== 'boolean') {
    throw new Error('EMAIL_VERIFICATION_RATE_LIMIT_RESULT_INVALID')
  }
  if (!edge.success) return { applicable: true, allowed: false }

  const allowed = await consumeEmailVerificationSendBudget(
    pool,
    'hmac-sha256:k1:' + emailDigest,
    'email-verification-send-2026-12-20.v1',
  )
  return { applicable: true, allowed }
}
