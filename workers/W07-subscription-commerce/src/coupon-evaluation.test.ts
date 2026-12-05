import { describe, expect, it } from 'vitest';
import { digestCouponCode, evaluateCoupon, type CouponDefinition } from './coupon-evaluation.js';

const now = '2026-12-06T00:00:00.000Z';
const coupon: CouponDefinition = {
  couponId: 'cpn_01', version: 2, issuerType: 'CREATOR', issuerId: 'creator_1',
  status: 'ACTIVE', eligibleProduct: 'MEMBERSHIP_PLAN', eligibleCreatorIds: ['creator_1'],
  eligiblePlanIds: ['plan_1'], eligibleBuyerIds: [], currency: 'USD',
  startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2027-01-01T00:00:00.000Z',
  maxRedemptions: 100, perBuyerLimit: 1, minimumSubtotalMinor: 500,
  discount: { kind: 'PERCENTAGE', basisPoints: 1500 },
};
const context = {
  buyerId: 'buyer_1', productType: 'MEMBERSHIP_PLAN' as const, creatorId: 'creator_1',
  planId: 'plan_1', currency: 'USD', subtotalMinor: 1200, now,
  priorBuyerRedemptions: 0, committedRedemptions: 4,
};

describe('Phase 5B coupon evaluation', () => {
  it('calculates percentage discounts using integer basis points and rounds down', () => {
    expect(evaluateCoupon(coupon, { ...context, subtotalMinor: 999 })).toMatchObject({
      couponId: 'cpn_01', couponVersion: 2, eligibleSubtotalMinor: 999,
      discountMinor: 149, payableBeforeTaxMinor: 850,
    });
  });

  it('calculates fixed amount discounts in the exact currency', () => {
    const result = evaluateCoupon({ ...coupon, discount: { kind: 'FIXED_AMOUNT', amountMinor: 300, currency: 'USD' } }, context);
    expect(result).toMatchObject({ discountMinor: 300, payableBeforeTaxMinor: 900 });
  });

  it('rejects currency mismatch, inactive, expired, out-of-scope and exhausted coupons uniformly', () => {
    const cases = [
      [{ ...context, currency: 'EUR' }, coupon],
      [context, { ...coupon, status: 'SUSPENDED' as const }],
      [{ ...context, now: '2027-01-01T00:00:00.000Z' }, coupon],
      [{ ...context, creatorId: 'creator_2' }, coupon],
      [{ ...context, committedRedemptions: 100 }, coupon],
      [{ ...context, priorBuyerRedemptions: 1 }, coupon],
      [{ ...context, productType: 'SINGLE_ARTICLE' as const }, coupon],
      [{ ...context, planId: 'plan_2' }, coupon],
    ] as const;
    for (const [ctx, definition] of cases) {
      expect(() => evaluateCoupon(definition, ctx)).toThrow();
    }
  });

  it('rejects a discount that would make the order free', () => {
    expect(() => evaluateCoupon({
      ...coupon, discount: { kind: 'PERCENTAGE', basisPoints: 9999 },
    }, { ...context, subtotalMinor: 1 })).toThrow();
    expect(() => evaluateCoupon({
      ...coupon, discount: { kind: 'FIXED_AMOUNT', amountMinor: 1200, currency: 'USD' },
    }, context)).toThrow();
  });

  it('rejects malformed numeric definitions and unsafe values', () => {
    expect(() => evaluateCoupon({
      ...coupon, discount: { kind: 'PERCENTAGE', basisPoints: 10_000 },
    }, context)).toThrow();
    expect(() => evaluateCoupon(coupon, { ...context, subtotalMinor: Number.MAX_SAFE_INTEGER + 1 })).toThrow();
  });

  it('stores only a SHA-256 digest for normalized codes', async () => {
    const upper = await digestCouponCode('LuckRead-2026-X');
    const lower = await digestCouponCode('luckread-2026-x');
    expect(upper).toBe(lower);
    expect(upper).toMatch(/^[a-f0-9]{64}$/);
    await expect(digestCouponCode('short')).rejects.toThrow();
  });
});
