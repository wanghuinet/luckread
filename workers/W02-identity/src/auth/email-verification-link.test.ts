import { describe, expect, it } from 'vitest'
import { buildEmailVerificationCompletionUrl } from './email-verification-link.js'

describe('Better Auth email verification link adapter', () => {
  it('rewrites the private Better Auth endpoint to the canonical W02 completion route', () => {
    const url = buildEmailVerificationCompletionUrl(
      'https://luckread.com/api/auth/verify-email?token=abcdefghijklmnopqrstuvwxyz0123456789&callbackURL=https%3A%2F%2Fluckread.com%2Flogin',
    )
    expect(url).toBe('https://sso.luckread.com/v1/auth/verification/complete?token=abcdefghijklmnopqrstuvwxyz0123456789')
    expect(url).not.toContain('/api/auth/verify-email')
  })

  it('rejects an unexpected origin or path instead of sending a raw internal URL', () => {
    expect(() => buildEmailVerificationCompletionUrl('https://evil.example/api/auth/verify-email?token=abcdefghijklmnopqrstuvwxyz0123456789'))
      .toThrow('EMAIL_VERIFICATION_URL_INVALID')
    expect(() => buildEmailVerificationCompletionUrl('https://luckread.com/api/auth/sign-in/email?token=abcdefghijklmnopqrstuvwxyz0123456789'))
      .toThrow('EMAIL_VERIFICATION_URL_INVALID')
  })

  it('rejects missing, duplicate, short, long, or malformed verification tokens', () => {
    const base = 'https://luckread.com/api/auth/verify-email'
    for (const url of [
      base,
      base + '?token=short',
      base + '?token=abcdefghijklmnopqrstuvwxyz0123456789&token=anotherabcdefghijklmnopqrstuvwxyz',
      base + '?token=' + 'a'.repeat(513),
      base + '?token=invalid%20token%20value',
    ]) {
      expect(() => buildEmailVerificationCompletionUrl(url)).toThrow()
    }
  })
})
