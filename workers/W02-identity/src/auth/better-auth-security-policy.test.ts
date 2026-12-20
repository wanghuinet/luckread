import { describe, expect, it } from 'vitest'
import {
  LUCKREAD_BETTER_AUTH_IP_ADDRESS_HEADERS,
  LUCKREAD_BETTER_AUTH_RATE_LIMIT_CUSTOM_RULES,
} from './better-auth-security-policy.js'

describe('Better Auth authentication abuse policy', () => {
  it('trusts only Cloudflare’s client IP header at the W02 boundary', () => {
    expect(LUCKREAD_BETTER_AUTH_IP_ADDRESS_HEADERS).toEqual(['cf-connecting-ip'])
  })

  it('pins strict per-route windows for credential and recovery endpoints', () => {
    expect(LUCKREAD_BETTER_AUTH_RATE_LIMIT_CUSTOM_RULES).toMatchObject({
      '/sign-in/email': { window: 10, max: 3 },
      '/sign-up/email': { window: 10, max: 3 },
      '/request-password-reset': { window: 60, max: 3 },
      '/reset-password': { window: 60, max: 3 },
      '/send-verification-email': { window: 60, max: 3 },
      '/verify-email': { window: 60, max: 5 },
      '/two-factor/*': { window: 10, max: 3 },
    })
  })
})
