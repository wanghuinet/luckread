export type CouponDiscountDefinition =
  | Readonly<{
      method: 'FIXED_AMOUNT'
      currency: string
      amountMinor: number
    }>
  | Readonly<{
      method: 'PERCENT_BPS'
      basisPoints: number
    }>

export type CouponDiscountInput = Readonly<{
  subtotalMinor: number
  currency: string
  minimumSubtotalMinor: number
  definition: CouponDiscountDefinition
}>

export type CouponDiscountResult = Readonly<{
  subtotalMinor: number
  discountMinor: number
  payableBeforeTaxMinor: number
  currency: string
  method: CouponDiscountDefinition['method']
  value: number
}>

export type CouponPricingErrorCode =
  | 'INVALID_AMOUNT'
  | 'INVALID_CURRENCY'
  | 'CURRENCY_MISMATCH'
  | 'MINIMUM_SUBTOTAL_NOT_MET'
  | 'INVALID_DISCOUNT'
  | 'ZERO_PAYABLE_NOT_ALLOWED'

export class CouponPricingError extends Error {
  constructor(readonly code: CouponPricingErrorCode) {
    super(code)
    this.name = 'CouponPricingError'
  }
}

const isSafePositiveMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

const isSafeNonNegativeMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isCurrency = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Z]{3}$/.test(value)

/**
 * Calculate a coupon discount using integer minor units only.
 *
 * Percentage discounts use exact BigInt multiplication and round down to the
 * smallest currency unit. The result is always positive and strictly less
 * than the subtotal: zero-payable/100% checkout is not admitted in v1.
 * Tax is deliberately excluded; the admitted tax authority must calculate it
 * on the discounted taxable basis after this function returns.
 */
export function calculateCouponDiscount(input: CouponDiscountInput): CouponDiscountResult {
  if (!isSafePositiveMinor(input.subtotalMinor) ||
      !isSafeNonNegativeMinor(input.minimumSubtotalMinor)) {
    throw new CouponPricingError('INVALID_AMOUNT')
  }
  if (!isCurrency(input.currency)) throw new CouponPricingError('INVALID_CURRENCY')
  if (input.subtotalMinor < input.minimumSubtotalMinor) {
    throw new CouponPricingError('MINIMUM_SUBTOTAL_NOT_MET')
  }

  let discountMinor: number
  let value: number

  if (input.definition.method === 'FIXED_AMOUNT') {
    if (!isCurrency(input.definition.currency)) throw new CouponPricingError('INVALID_CURRENCY')
    if (input.definition.currency !== input.currency) {
      throw new CouponPricingError('CURRENCY_MISMATCH')
    }
    if (!isSafePositiveMinor(input.definition.amountMinor)) {
      throw new CouponPricingError('INVALID_DISCOUNT')
    }
    discountMinor = input.definition.amountMinor
    value = input.definition.amountMinor
  } else if (input.definition.method === 'PERCENT_BPS') {
    const basisPoints = input.definition.basisPoints
    if (!Number.isSafeInteger(basisPoints) || basisPoints < 1 || basisPoints > 9_999) {
      throw new CouponPricingError('INVALID_DISCOUNT')
    }
    discountMinor = Number((BigInt(input.subtotalMinor) * BigInt(basisPoints)) / 10_000n)
    value = basisPoints
  } else {
    throw new CouponPricingError('INVALID_DISCOUNT')
  }

  if (!Number.isSafeInteger(discountMinor) || discountMinor <= 0) {
    throw new CouponPricingError('INVALID_DISCOUNT')
  }
  if (discountMinor >= input.subtotalMinor) {
    throw new CouponPricingError('ZERO_PAYABLE_NOT_ALLOWED')
  }

  return {
    subtotalMinor: input.subtotalMinor,
    discountMinor,
    payableBeforeTaxMinor: input.subtotalMinor - discountMinor,
    currency: input.currency,
    method: input.definition.method,
    value,
  }
}
