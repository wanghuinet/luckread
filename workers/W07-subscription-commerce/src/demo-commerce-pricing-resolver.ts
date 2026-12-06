/// <reference types="@cloudflare/workers-types" />

import { resolveCommerceOrderItems, type ResolvedCommerceOrderItems } from './order-item-resolution.js';
import type { AuthoritativelyPricedOrder } from './order-persistence.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import { applyDemoTaxPricing, isDemoPricingEnabled } from './demo-tax-pricing.js';
import { applyTaxJarSandboxPricing, type TaxJarSandboxAddress } from './taxjar-sandbox-pricing.js';
import { SubscriptionRuntimeError } from './subscription-runtime.js';
import {
  getW07MembershipPostgresPool,
  type W07MembershipDatabaseRuntimeEnv,
} from './neon/membership-database-runtime.js';
import { getW07PaymentWebhookPostgresPool, type W07PaymentMethodReadRuntimeEnv } from './neon/payment-method-read-runtime.js';

export type DemoCommercePricingEnv = Readonly<{
  HYPERSWITCH_ENVIRONMENT?: string | null;
  COMMERCE_PRICING_MODE?: string | null;
  COMMERCE_DEMO_TAX_PROVIDER?: string | null;
  TAXJAR_SANDBOX_API_KEY?: string | null;
  TAXJAR_DEMO_FROM_STREET?: string | null;
  TAXJAR_DEMO_FROM_CITY?: string | null;
  TAXJAR_DEMO_FROM_STATE?: string | null;
  TAXJAR_DEMO_FROM_ZIP?: string | null;
  TAXJAR_DEMO_TO_STREET?: string | null;
  TAXJAR_DEMO_TO_CITY?: string | null;
  TAXJAR_DEMO_TO_STATE?: string | null;
  TAXJAR_DEMO_TO_ZIP?: string | null;
}> & W07MembershipDatabaseRuntimeEnv & W07PaymentMethodReadRuntimeEnv;

type DemoCommercePricingDependencies = Readonly<{
  getMembershipPostgresPool?: (env: DemoCommercePricingEnv) => W07WebhookPostgresPool;
  getFinancePostgresPool?: (env: DemoCommercePricingEnv) => W07WebhookPostgresPool;
  resolvedItems?: ResolvedCommerceOrderItems;
  lineDiscountsMinor?: readonly number[];
  resolveItems?: typeof resolveCommerceOrderItems;
  applyTaxJar?: typeof applyTaxJarSandboxPricing;
}>;

function address(env: DemoCommercePricingEnv, prefix: 'FROM' | 'TO'): TaxJarSandboxAddress {
  return prefix === 'FROM'
    ? {
        street: env.TAXJAR_DEMO_FROM_STREET ?? '',
        city: env.TAXJAR_DEMO_FROM_CITY ?? '',
        state: env.TAXJAR_DEMO_FROM_STATE ?? '',
        zip: env.TAXJAR_DEMO_FROM_ZIP ?? '',
      }
    : {
        street: env.TAXJAR_DEMO_TO_STREET ?? '',
        city: env.TAXJAR_DEMO_TO_CITY ?? '',
        state: env.TAXJAR_DEMO_TO_STATE ?? '',
        zip: env.TAXJAR_DEMO_TO_ZIP ?? '',
      };
}

/**
 * Shared owning-domain Demo resolver for customer-present checkout and scheduled
 * renewals. It always resolves the immutable plan/version from the Neon D1-01 membership database first,
 * then applies the explicitly selected Demo tax adapter. It never creates
 * production prices or silently substitutes a missing tax provider.
 */
export async function resolveDemoCommercePricing(
  env: DemoCommercePricingEnv,
  input: unknown,
  dependencies: DemoCommercePricingDependencies = {},
): Promise<AuthoritativelyPricedOrder> {
  if (!isDemoPricingEnabled(env.COMMERCE_PRICING_MODE, env.HYPERSWITCH_ENVIRONMENT)) {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
  }

  const resolveItems = dependencies.resolveItems ?? resolveCommerceOrderItems;
  const resolved = dependencies.resolvedItems ?? await resolveItems(
    (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env),
    (dependencies.getFinancePostgresPool ?? getW07PaymentWebhookPostgresPool)(env),
    input,
  );

  if (env.COMMERCE_DEMO_TAX_PROVIDER === 'synthetic') {
    return dependencies.lineDiscountsMinor === undefined
      ? applyDemoTaxPricing(resolved)
      : applyDemoTaxPricing(resolved, dependencies.lineDiscountsMinor);
  }

  if (env.COMMERCE_DEMO_TAX_PROVIDER === 'taxjar-sandbox') {
    try {
      const applyTaxJar = dependencies.applyTaxJar ?? applyTaxJarSandboxPricing;
      const taxConfig = {
        apiKey: env.TAXJAR_SANDBOX_API_KEY ?? undefined,
        fromAddress: address(env, 'FROM'),
        toAddress: address(env, 'TO'),
      };
      return dependencies.lineDiscountsMinor === undefined
        ? await applyTaxJar(resolved, taxConfig)
        : await applyTaxJar(resolved, taxConfig, dependencies.lineDiscountsMinor);
    } catch {
      // Keep vendor errors and credentials out of the Worker response.
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
    }
  }

  // Demo pricing is closed unless the tax provider is explicitly selected.
  throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
}


type RenewalPricingInput = Readonly<{ request: unknown }>

/**
 * Adapter for W07's renewal runtime envelope. The shared commerce resolver
 * accepts the exact customer-present order request, not the enclosing cycle
 * and offer metadata. Keep the owning-domain pricing path identical while
 * preventing renewal-only fields from being interpreted as client order data.
 */
export function resolveDemoRenewalPricing(
  env: DemoCommercePricingEnv,
  input: RenewalPricingInput,
  dependencies: DemoCommercePricingDependencies = {},
): Promise<AuthoritativelyPricedOrder> {
  return resolveDemoCommercePricing(env, input.request, dependencies)
}
