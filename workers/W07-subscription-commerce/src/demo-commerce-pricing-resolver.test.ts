/// <reference types="@cloudflare/workers-types" />

import { describe, expect, it, vi } from 'vitest';
import { resolveDemoCommercePricing, resolveDemoRenewalPricing, type DemoCommercePricingEnv } from './demo-commerce-pricing-resolver.js';
import type { ResolvedCommerceOrderItems } from './order-item-resolution.js';
import type { AuthoritativelyPricedOrder } from './order-persistence.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';

const membershipPool = {
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  connect: vi.fn(async () => { throw new Error('read-only resolver must not open a transaction'); }),
} as unknown as W07WebhookPostgresPool;
const financePool = {
  query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  connect: vi.fn(async () => { throw new Error('read-only resolver must not open a transaction'); }),
} as unknown as W07WebhookPostgresPool;
const input = { items: [{ itemRef: 'plan_' + 'a'.repeat(64), quantity: 1 }] };
const resolved: ResolvedCommerceOrderItems = {
  currency: 'USD',
  items: [{
    itemType: 'MEMBERSHIP_PLAN',
    itemRef: 'plan_' + 'a'.repeat(64),
    itemVersion: '3',
    quantity: 1,
    unitAmountMinor: 1200,
    currency: 'USD',
    itemSnapshotJson: JSON.stringify({ planId: 'plan_' + 'a'.repeat(64), planVersion: 3 }),
  }],
};
const priced: AuthoritativelyPricedOrder = {
  currency: 'USD',
  pricingMode: 'demo',
  items: [{
    ...resolved.items[0]!,
    lineDiscountMinor: 0,
    lineTaxMinor: 96,
  }],
};

function env(overrides: Partial<DemoCommercePricingEnv> = {}): DemoCommercePricingEnv {
  return {
    W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
    W07_DATABASE_DRIVER: 'neon',
    HYPERDRIVE_MEMBERSHIP_DB: { connectionString: 'postgresql://test.local/luckread' },
    HYPERDRIVE_FINANCE_DB: { connectionString: 'postgresql://test.local/luckread_finance' },
    COMMERCE_PRICING_MODE: 'demo',
    HYPERSWITCH_ENVIRONMENT: 'sandbox',
    COMMERCE_DEMO_TAX_PROVIDER: 'taxjar-sandbox',
    TAXJAR_SANDBOX_API_KEY: 'taxjar-sandbox-key',
    TAXJAR_DEMO_FROM_STREET: '100 Main St',
    TAXJAR_DEMO_FROM_CITY: 'Austin',
    TAXJAR_DEMO_FROM_STATE: 'TX',
    TAXJAR_DEMO_FROM_ZIP: '78701',
    TAXJAR_DEMO_TO_STREET: '200 Congress Ave',
    TAXJAR_DEMO_TO_CITY: 'Austin',
    TAXJAR_DEMO_TO_STATE: 'TX',
    TAXJAR_DEMO_TO_ZIP: '78701',
    ...overrides,
  };
}

describe('shared Demo commerce pricing resolver', () => {
  it('reuses the exact sandbox TaxJar adapter and server-resolved immutable plan', async () => {
    const resolveItems = vi.fn(async () => resolved);
    const applyTaxJar = vi.fn(async () => priced);

    const result = await resolveDemoCommercePricing(env(), input, { getMembershipPostgresPool: () => membershipPool, getFinancePostgresPool: () => financePool, resolveItems, applyTaxJar });

    expect(result).toEqual(priced);
    expect(resolveItems).toHaveBeenCalledWith(membershipPool, financePool, input);
    expect(applyTaxJar).toHaveBeenCalledWith(resolved, {
      apiKey: 'taxjar-sandbox-key',
      fromAddress: { street: '100 Main St', city: 'Austin', state: 'TX', zip: '78701' },
      toAddress: { street: '200 Congress Ave', city: 'Austin', state: 'TX', zip: '78701' },
    });
  });

  it('fails closed before reading the offer unless the provider is in Demo sandbox mode', async () => {
    const resolveItems = vi.fn(async () => resolved);
    const applyTaxJar = vi.fn(async () => priced);

    await expect(resolveDemoCommercePricing(
      env({ HYPERSWITCH_ENVIRONMENT: 'production' }),
      input,
      { getMembershipPostgresPool: () => membershipPool, getFinancePostgresPool: () => financePool, resolveItems, applyTaxJar },
    )).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

    expect(resolveItems).not.toHaveBeenCalled();
    expect(applyTaxJar).not.toHaveBeenCalled();
  });

  it('does not silently fall back when the Demo tax provider is missing or unknown', async () => {
    const resolveItems = vi.fn(async () => resolved);
    const applyTaxJar = vi.fn(async () => priced);

    await expect(resolveDemoCommercePricing(
      env({ COMMERCE_DEMO_TAX_PROVIDER: 'unconfigured' }),
      input,
      { resolveItems, applyTaxJar },
    )).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

    expect(resolveItems).toHaveBeenCalledTimes(1);
    expect(applyTaxJar).not.toHaveBeenCalled();
  });

  it('unwraps the W07 renewal envelope before invoking the shared order-item resolver', async () => {
    const resolveItems = vi.fn(async () => resolved);
    const applyTaxJar = vi.fn(async () => priced);
    const renewalInput = {
      cycle: { cycle_id: 'rcy_' + 'a'.repeat(26) },
      offer: { planId: 'plan_' + 'a'.repeat(64), planVersion: 3 },
      request: input,
    };

    const result = await resolveDemoRenewalPricing(env(), renewalInput, { getMembershipPostgresPool: () => membershipPool, getFinancePostgresPool: () => financePool, resolveItems, applyTaxJar });

    expect(result).toEqual(priced);
    expect(resolveItems).toHaveBeenCalledTimes(1);
    expect(resolveItems).toHaveBeenCalledWith(membershipPool, financePool, input);
    expect(resolveItems).not.toHaveBeenCalledWith(membershipPool, financePool, renewalInput);
  });
});
