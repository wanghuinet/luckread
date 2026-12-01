const SUMSUB_API_ORIGIN = 'https://api.sumsub.com'
const ACCESS_TOKEN_PATH = '/resources/accessTokens/sdk'
const TOKEN_TTL_SECONDS = 600

type SumsubAccessTokenEnv = Readonly<{
  SUMSUB_APP_TOKEN?: string
  SUMSUB_SECRET_KEY?: string
  SUMSUB_VERIFICATION_LEVEL?: string
  SUMSUB_ENVIRONMENT?: string
}>

export class SumsubAccessTokenError extends Error {
  constructor(readonly code: 'CONFIGURATION_MISSING' | 'INVALID_PRINCIPAL' | 'PROVIDER_UNAVAILABLE') {
    super(code)
    this.name = 'SumsubAccessTokenError'
  }
}

function isSafeIdentifier(value: string): boolean {
  return value.length > 0 && value.length <= 256 && value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value)
}

async function signRequest(secret: string, timestamp: string, method: string, uri: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const signature = await crypto.subtle.sign(
    'HMAC', key, new TextEncoder().encode(timestamp + method.toUpperCase() + uri + body),
  )
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Generate a short-lived Sumsub SDK token bound to the authenticated LuckRead principal. */
export async function createSumsubBuyerVerificationSession(
  buyerUserId: string,
  env: SumsubAccessTokenEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<{ token: string; expiresInSeconds: number }> {
  if (!isSafeIdentifier(buyerUserId)) throw new SumsubAccessTokenError('INVALID_PRINCIPAL')
  const appToken = env.SUMSUB_APP_TOKEN
  const secret = env.SUMSUB_SECRET_KEY
  const levelName = env.SUMSUB_VERIFICATION_LEVEL
  if (!appToken || appToken.length > 512 || !secret || secret.length > 4096 ||
      !levelName || levelName.length > 128 || levelName.trim() !== levelName ||
      env.SUMSUB_ENVIRONMENT?.trim().toLowerCase() !== 'sandbox') {
    throw new SumsubAccessTokenError('CONFIGURATION_MISSING')
  }

  const body = JSON.stringify({ ttlInSecs: TOKEN_TTL_SECONDS, userId: buyerUserId, levelName })
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = await signRequest(secret, timestamp, 'POST', ACCESS_TOKEN_PATH, body)
  let response: Response
  try {
    response = await fetchImpl(SUMSUB_API_ORIGIN + ACCESS_TOKEN_PATH, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-App-Token': appToken,
        'X-App-Access-Ts': timestamp,
        'X-App-Access-Sig': signature,
      },
      body,
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new SumsubAccessTokenError('PROVIDER_UNAVAILABLE')
  }
  if (!response.ok) throw new SumsubAccessTokenError('PROVIDER_UNAVAILABLE')
  let payload: unknown
  try { payload = await response.json() as unknown } catch {
    throw new SumsubAccessTokenError('PROVIDER_UNAVAILABLE')
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      typeof (payload as { token?: unknown }).token !== 'string' ||
      !(payload as { token: string }).token ||
      (payload as { token: string }).token.length > 1024 ||
      (payload as { userId?: unknown }).userId !== buyerUserId) {
    throw new SumsubAccessTokenError('PROVIDER_UNAVAILABLE')
  }
  return { token: (payload as { token: string }).token, expiresInSeconds: TOKEN_TTL_SECONDS }
}
