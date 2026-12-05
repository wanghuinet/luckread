import { SubscriptionRuntimeError } from './subscription-runtime.js';

export type CouponDiscount =
  | Readonly<{ kind: 'FIXED_AMOUNT'; amountMinor: number; currency: string }>
  | Readonly<{ kind: 'PERCENTAGE'; basisPoints: number }>;

export type CouponDefinition = Readonly<{
  couponId: string;
  version: number;
  issuerType: 'CREATOR' | 'PLATFORM';
  issuerId: string;
  status: 'DRAFT' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
  eligibleProduct: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE' | 'BOTH';
  eligibleCreatorIds: readonly string[];
  eligiblePlanIds: readonly string[];
  eligibleBuyerIds: readonly string[];
  currency: string;
  startsAt: string;
  endsAt: string;
  maxRedemptions: number;
  perBuyerLimit: number;
  minimumSubtotalMinor: number;
  discount: CouponDiscount;
}>;

export type CouponCheckoutContext = Readonly<{
  buyerId: string;
  productType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE';
  creatorId: string;
  planId?: string;
  currency: string;
  subtotalMinor: number;
  now: string;
  priorBuyerRedemptions: number;
  committedRedemptions: number;
}>;

export type CouponDiscountResult = Readonly<{
  couponId: string;
  couponVersion: number;
  issuerType: 'CREATOR' | 'PLATFORM';
  issuerId: string;
  currency: string;
  eligibleSubtotalMinor: number;
  discountMinor: number;
  payableBeforeTaxMinor: number;
  calculation: CouponDiscount;
}>;

const fail = (): never => {
  // Avoid revealing whether a code exists, belongs to another creator, or is exhausted.
  throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404);
};

const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 &&
  value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);

const validIso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

const safeMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function validateDefinition(coupon: CouponDefinition): void {
  if (!validId(coupon.couponId) || !validId(coupon.issuerId) ||
      !Number.isSafeInteger(coupon.version) || coupon.version < 1 ||
      !/^[A-Z]{3}$/.test(coupon.currency) ||
      !validIso(coupon.startsAt) || !validIso(coupon.endsAt) ||
      Date.parse(coupon.endsAt) <= Date.parse(coupon.startsAt) ||
      !Number.isSafeInteger(coupon.maxRedemptions) || coupon.maxRedemptions < 1 ||
      !Number.isSafeInteger(coupon.perBuyerLimit) || coupon.perBuyerLimit < 1 ||
      !safeMinor(coupon.minimumSubtotalMinor) ||
      !Array.isArray(coupon.eligibleCreatorIds) || !Array.isArray(coupon.eligiblePlanIds) ||
      !Array.isArray(coupon.eligibleBuyerIds)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  if (coupon.discount.kind === 'FIXED_AMOUNT') {
    if (!safeMinor(coupon.discount.amountMinor) || coupon.discount.amountMinor < 1 ||
        coupon.discount.currency !== coupon.currency) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
    }
  } else if (coupon.discount.kind === 'PERCENTAGE') {
    if (!Number.isSafeInteger(coupon.discount.basisPoints) ||
        coupon.discount.basisPoints < 1 || coupon.discount.basisPoints > 9999) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
    }
  } else {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
}

/** Integer-only coupon evaluation. This is a deterministic calculation, not a capacity reservation. */
export function evaluateCoupon(
  coupon: CouponDefinition,
  context: CouponCheckoutContext,
): CouponDiscountResult {
  validateDefinition(coupon);
  if (!validId(context.buyerId) || !validId(context.creatorId) ||
      !validIso(context.now) || !safeMinor(context.subtotalMinor) ||
      !Number.isSafeInteger(context.priorBuyerRedemptions) || context.priorBuyerRedemptions < 0 ||
      !Number.isSafeInteger(context.committedRedemptions) || context.committedRedemptions < 0) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }

  const now = Date.parse(context.now);
  if (coupon.status !== 'ACTIVE' || now < Date.parse(coupon.startsAt) ||
      now >= Date.parse(coupon.endsAt) ||
      coupon.committedRedemptions === undefined) {
    // The last condition is intentionally not used as a source of truth. Capacity comes from context.
  }
  if (coupon.status !== 'ACTIVE' || now < Date.parse(coupon.startsAt) ||
      now >= Date.parse(coupon.endsAt) ||
      context.committedRedemptions >= coupon.maxRedemptions ||
      context.priorBuyerRedemptions >= coupon.perBuyerLimit ||
      (coupon.eligibleBuyerIds.length > 0 && !coupon.eligibleBuyerIds.includes(context.buyerId)) ||
      (coupon.eligibleCreatorIds.length > 0 && !coupon.eligibleCreatorIds.includes(context.creatorId)) ||
      (coupon.eligibleProduct !== 'BOTH' && coupon.eligibleProduct !== context.productType) ||
      (coupon.eligiblePlanIds.length > 0 &&
        (context.productType !== 'MEMBERSHIP_PLAN' || !context.planId ||
          !coupon.eligiblePlanIds.includes(context.planId))) ||
      context.currency !== coupon.currency ||
      context.subtotalMinor < coupon.minimumSubtotalMinor) {
    return fail();
  }

  let discountMinor: number;
  if (coupon.discount.kind === 'FIXED_AMOUNT') {
    if (coupon.discount.currency !== context.currency) return fail();
    discountMinor = Math.min(coupon.discount.amountMinor, context.subtotalMinor);
  } else {
    // Round down in minor units; no floating point and no percentage over 100%.
    discountMinor = Math.floor((context.subtotalMinor * coupon.discount.basisPoints) / 10_000);
  }
  if (!Number.isSafeInteger(discountMinor) || discountMinor < 1 ||
      discountMinor >= context.subtotalMinor) {
    // V1 rejects a zero-payable order until a separate zero-payment fulfillment path exists.
    return fail();
  }

  return Object.freeze({
    couponId: coupon.couponId,
    couponVersion: coupon.version,
    issuerType: coupon.issuerType,
    issuerId: coupon.issuerId,
    currency: context.currency,
    eligibleSubtotalMinor: context.subtotalMinor,
    discountMinor,
    payableBeforeTaxMinor: context.subtotalMinor - discountMinor,
    calculation: Object.freeze({ ...coupon.discount }),
  });
}

/** Store only this digest; callers must never persist or log the plaintext coupon code. */
export async function digestCouponCode(rawCode: string): Promise<string> {
  if (typeof rawCode !== 'string' || rawCode.length < 12 || rawCode.length > 128 ||
      !/^[A-Za-z0-9-]+$/.test(rawCode)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }
  const normalized = rawCode.toUpperCase();
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
