import { describe, expect, it } from 'vitest'
import { digestCouponCode, generateCouponCode, normalizeCouponCode, CouponCodeError } from './coupon-code.js'

describe('Phase 5B coupon code handling', () => {
  it('generates a 192-bit high-entropy code in the canonical alphabet', () => {
    const bytes = new Uint8Array(24).fill(0xab)
    const fakeCrypto = { getRandomValues<T extends ArrayBufferView | null>(array: T): T {
      if (array) new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(bytes)
      return array
    } } as Crypto
    expect(generateCouponCode(fakeCrypto)).toBe('LR' + 'AB'.repeat(24))
  })

  it('normalizes only the canonical code and returns uppercase', () => {
    const code = 'LR' + 'aB'.repeat(24)
    expect(normalizeCouponCode('  ' + code + '  ')).toBe('LR' + 'AB'.repeat(24))
  })

  it('rejects malformed, short, empty and non-string codes', () => {
    for (const value of ['', 'LR1234', 'LR' + 'G0'.repeat(24), null, 42]) {
      expect(() => normalizeCouponCode(value)).toThrowError(CouponCodeError)
    }
  })

  it('stores only a stable one-way SHA-256 digest, never the raw code', async () => {
    const code = 'LR' + 'AB'.repeat(24)
    const digest = await digestCouponCode(code)
    expect(digest).toMatch(/^[a-f0-9]{64}$/)
    expect(digest).not.toContain(code)
    expect(await digestCouponCode(code.toLowerCase())).toBe(digest)
  })
})
