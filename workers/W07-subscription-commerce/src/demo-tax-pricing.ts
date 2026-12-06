import type { ResolvedCommerceOrderItems } from './order-item-resolution.js';
import type { AuthoritativelyPricedOrder } from './order-persistence.js';

export const DEMO_TAX_RATE_BASIS_POINTS = 500;
export const DEMO_TAX_PROVIDER = 'luckread-demo-fixed-rate';

export function isDemoPricingEnabled(mode: unknown, hyperswitchEnvironment: unknown): boolean {
  return mode === 'demo' && hyperswitchEnvironment === 'sandbox';
}

/**
 * Synthetic test tax only. This is deliberately not a tax engine and must never
 * be used for production charging, filing, or reporting. Optional line discounts
 * are validated and tax is simulated on each discounted line basis.
 */
export function applyDemoTaxPricing(
  resolved: ResolvedCommerceOrderItems,
  lineDiscountsMinor: readonly number[] = resolved.items.map(() => 0),
): AuthoritativelyPricedOrder {
  if (!resolved || !/^[A-Z]{3}$/.test(resolved.currency) ||
      !Array.isArray(resolved.items) || resolved.items.length < 1 || resolved.items.length > 50 ||
      !Array.isArray(lineDiscountsMinor) || lineDiscountsMinor.length !== resolved.items.length) {
    throw new TypeError('Invalid resolved order items for Demo tax pricing');
  }

  const items = resolved.items.map((item, index) => {
    const lineSubtotalMinor = item.unitAmountMinor * item.quantity;
    const lineDiscountMinor = lineDiscountsMinor[index];
    if (!Number.isSafeInteger(lineSubtotalMinor) || lineSubtotalMinor < 1 ||
        !Number.isSafeInteger(lineDiscountMinor) || lineDiscountMinor < 0 ||
        lineDiscountMinor >= lineSubtotalMinor) {
      throw new TypeError('Demo tax line discount or subtotal is invalid');
    }
    const taxableBasisMinor = lineSubtotalMinor - lineDiscountMinor;
    const taxMinor = Number((BigInt(taxableBasisMinor) * BigInt(DEMO_TAX_RATE_BASIS_POINTS) + 5000n) / 10000n);
    let snapshot: unknown;
    try {
      snapshot = JSON.parse(item.itemSnapshotJson) as unknown;
    } catch {
      throw new TypeError('Resolved membership offer snapshot is invalid');
    }
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new TypeError('Resolved membership offer snapshot is invalid');
    }
    const demoSnapshot = {
      ...(snapshot as Record<string, unknown>),
      luckreadPricing: {
        mode: 'demo',
        taxProvider: DEMO_TAX_PROVIDER,
        taxRateBasisPoints: DEMO_TAX_RATE_BASIS_POINTS,
        taxMinor,
        disclaimer: 'SIMULATED_ONLY_NOT_FOR_TAX_REPORTING',
      },
    };
    return {
      ...item,
      lineDiscountMinor,
      lineTaxMinor: taxMinor,
      itemSnapshotJson: JSON.stringify(demoSnapshot),
    };
  });

  return { currency: resolved.currency, pricingMode: 'demo', items };
}
