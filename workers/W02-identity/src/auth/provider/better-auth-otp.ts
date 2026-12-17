import { createOTP } from '@better-auth/utils/otp'

/** Provider-specific OTP generator isolated behind W02's adapter boundary. */
export const createProviderTotp = (secret: string, digits = 6, period = 30) =>
  createOTP(secret, { digits, period })
