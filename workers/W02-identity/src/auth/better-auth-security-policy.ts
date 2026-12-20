export const LUCKREAD_BETTER_AUTH_IP_ADDRESS_HEADERS = ['cf-connecting-ip']

/**
 * Explicitly pin Better Auth's route-specific protections rather than relying
 * on implicit defaults. The local rolling window is complemented by the
 * existing Cloudflare read/write rate-limit bindings.
 */
export const LUCKREAD_BETTER_AUTH_RATE_LIMIT_CUSTOM_RULES = {
  '/sign-in/email': { window: 10, max: 3 },
  '/sign-up/email': { window: 10, max: 3 },
  '/change-password': { window: 10, max: 3 },
  '/change-email': { window: 10, max: 3 },
  '/request-password-reset': { window: 60, max: 3 },
  '/reset-password': { window: 60, max: 3 },
  '/send-verification-email': { window: 60, max: 3 },
  '/verify-email': { window: 60, max: 5 },
  '/email-otp/send-verification-otp': { window: 60, max: 3 },
  '/email-otp/request-password-reset': { window: 60, max: 3 },
  '/two-factor/*': { window: 10, max: 3 },
}
