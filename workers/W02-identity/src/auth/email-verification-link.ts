const BETTER_AUTH_VERIFICATION_PATH = '/api/auth/verify-email'
const VERSIONED_VERIFICATION_PATH = '/v1/auth/verification/complete'
const PUBLIC_ORIGIN = 'https://luckread.com'
const IDENTITY_ORIGIN = 'https://sso.luckread.com'

/**
 * Better Auth generates a token URL on its internal auth base origin.
 * Convert only the one-time token into W02's versioned public SSO route.
 * The email link must never depend on a W01 verification proxy.
 */
export function buildEmailVerificationCompletionUrl(betterAuthUrl: string): string {
  let source: URL
  try {
    source = new URL(betterAuthUrl)
  } catch {
    throw new Error('EMAIL_VERIFICATION_URL_INVALID')
  }
  if (source.origin !== PUBLIC_ORIGIN || source.pathname !== BETTER_AUTH_VERIFICATION_PATH) {
    throw new Error('EMAIL_VERIFICATION_URL_INVALID')
  }
  const tokens = source.searchParams.getAll('token')
  const token = tokens[0]
  if (tokens.length !== 1 || !token || token.length < 16 || token.length > 512 ||
      !/^[A-Za-z0-9._~-]+$/.test(token)) {
    throw new Error('EMAIL_VERIFICATION_TOKEN_INVALID')
  }
  const completion = new URL(VERSIONED_VERIFICATION_PATH, IDENTITY_ORIGIN)
  completion.searchParams.set('token', token)
  return completion.toString()
}
