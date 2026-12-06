const COUPON_CODE_PATTERN = /^LR[A-F0-9]{48}$/
const HEX = '0123456789ABCDEF'

export class CouponCodeError extends Error {
  constructor() {
    super('INVALID_COUPON_CODE')
    this.name = 'CouponCodeError'
  }
}

/** Create a 192-bit coupon code. The raw value is returned once to the caller. */
export function generateCouponCode(random: Crypto = crypto): string {
  const bytes = random.getRandomValues(new Uint8Array(24))
  let encoded = ''
  for (const byte of bytes) {
    encoded += HEX[(byte >>> 4) & 0x0f] + HEX[byte & 0x0f]
  }
  return 'LR' + encoded
}

/** Normalize only the supported presentation form; never log or persist this value. */
export function normalizeCouponCode(value: unknown): string {
  if (typeof value !== 'string') throw new CouponCodeError()
  const normalized = value.trim().toUpperCase()
  if (!COUPON_CODE_PATTERN.test(normalized)) throw new CouponCodeError()
  return normalized
}

/** Return a lowercase SHA-256 hex digest suitable for persistence and indexed lookup. */
export async function digestCouponCode(value: unknown, subtle: SubtleCrypto = crypto.subtle): Promise<string> {
  const normalized = normalizeCouponCode(value)
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(normalized))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
