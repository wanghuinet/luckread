import { describe, expect, it } from 'vitest'
import { calculateCouponDiscount, CouponPricingError } from './coupon-pricing.js'

describe('Phase 5B integer coupon pricing', () => {
  it('applies a fixed amount in the exact currency', () => {
    expect(calculateCouponDiscount({
      subtotalMinor: 2500,
      currency: 'USD',
      minimumSubtotalMinor: 1000,
      definition: { method: 'FIXED_AMOUNT', currency: 'USD', amountMinor: 500 },
    })).toEqual({
      subtotalMinor: 2500,
      discountMinor: 500,
      payableBeforeTaxMinor: 2000,
      currency: 'USD',
      method: 'FIXED_AMOUNT',
      value: 500,
    })
  })

  it('rejects fixed-amount currency mismatch', () => {
    expect(() => calculateCouponDiscount({
      subtotalMinor: 2500, currency: 'USD', minimumSubtotalMinor: 0,
      definition: { method: 'FIXED_AMOUNT', currency: 'EUR', amountMinor: 500 },
    })).toThrowError(new CouponPricingError('CURRENCY_MISMATCH'))
  })

  it('uses integer basis points and rounds down to the minor unit', () => {
    expect(calculateCouponDiscount({
      subtotalMinor: 999,
      currency: 'USD',
      minimumSubtotalMinor: 1,
      definition: { method: 'PERCENT_BPS', basisPoints: 1250 },
    }).discountMinor).toBe(124)
  })

  it('uses exact arithmetic near the maximum safe integer', () => {
    const subtotalMinor = Number.MAX_SAFE_INTEGER
    const result = calculateCouponDiscount({
      subtotalMinor, currency: 'USD', minimumSubtotalMinor: 0,
      definition: { method: 'PERCENT_BPS', basisPoints: 9999 },
    })
    expect(result.discountMinor).toBe(Number((BigInt(subtotalMinor) * 9999n) / 10_000n))
    expect(result.payableBeforeTaxMinor).toBe(subtotalMinor - result.discountMinor)
  })

  it('rejects a subtotal below the configured minimum', () => {
    expect(() => calculateCouponDiscount({
      subtotalMinor: 999, currency: 'USD', minimumSubtotalMinor: 1000,
      definition: { method: 'PERCENT_BPS', basisPoints: 1000 },
    })).toThrowError(new CouponPricingError('MINIMUM_SUBTOTAL_NOT_MET'))
  })

  it('rejects zero and 100-percent discounts', () => {
    expect(() => calculateCouponDiscount({
      subtotalMinor: 1000, currency: 'USD', minimumSubtotalMinor: 0,
      definition: { method: 'PERCENT_BPS', basisPoints: 10_000 },
    })).toThrowError(new CouponPricingError('INVALID_DISCOUNT'))
    expect(() => calculateCouponDiscount({
      subtotalMinor: 1000, currency: 'USD', minimumSubtotalMinor: 0,
      definition: { method: 'FIXED_AMOUNT', currency: 'USD', amountMinor: 1000 },
    })).toThrowError(new CouponPricingError('ZERO_PAYABLE_NOT_ALLOWED'))
  })

  it('rejects percentage rounding that produces no positive discount', () => {
    expect(() => calculateCouponDiscount({
      subtotalMinor: 1, currency: 'USD', minimumSubtotalMinor: 0,
      definition: { method: 'PERCENT_BPS', basisPoints: 1 },
    })).toThrowError(new CouponPricingError('INVALID_DISCOUNT'))
  })

  it('rejects unsafe, negative and non-integer amounts', () => {
    for (const subtotalMinor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => calculateCouponDiscount({
        subtotalMinor, currency: 'USD', minimumSubtotalMinor: 0,
        definition: { method: 'PERCENT_BPS', basisPoints: 1000 },
      })).toThrowError(CouponPricingError)
    }
  })

  it('rejects malformed currency and invalid basis-point boundaries', () => {
    expect(() => calculateCouponDiscount({
      subtotalMinor: 1000, currency: 'usd', minimumSubtotalMinor: 0,
      definition: { method: 'PERCENT_BPS', basisPoints: 1000 },
    })).toThrowError(new CouponPricingError('INVALID_CURRENCY'))
    for (const basisPoints of [0, -1, 10_000, 1.5]) {
      expect(() => calculateCouponDiscount({
        subtotalMinor: 1000, currency: 'USD', minimumSubtotalMinor: 0,
        definition: { method: 'PERCENT_BPS', basisPoints },
      })).toThrowError(new CouponPricingError('INVALID_DISCOUNT'))
    }
  })
})
