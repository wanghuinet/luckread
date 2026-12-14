/// <reference types="@cloudflare/workers-types" />

import {
  validateCreateCommerceOrderRequest,
  type CreateCommerceOrderItem,
} from './order-request-validation.js';
import {
  resolvePurchasableMembershipPlanOffers,
  SubscriptionRuntimeError,
} from './subscription-runtime.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js';

export type ResolvedCommerceOrderItem = Readonly<{
  itemType: 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE';
  itemRef: string;
  /** Immutable version is stored as text in the OrderLine contract. */
  itemVersion: string;
  quantity: number;
  unitAmountMinor: number;
  currency: string;
  /** Bounded immutable offer snapshot; it does not grant access or represent payment. */
  itemSnapshotJson: string;
}>;

export type ResolvedCommerceOrderItems = Readonly<{
  currency: string;
  items: readonly ResolvedCommerceOrderItem[];
}>;

const MEMBERSHIP_PLAN_ID_PATTERN = /^plan_[a-f0-9]{64}$/;
const ARTICLE_OFFER_ID_PATTERN = /^aof_[a-f0-9]{64}$/;
const MAX_ITEM_SNAPSHOT_BYTES = 65_536;

function invalidItemReference(): never {
  // Deliberately hide whether an unsupported reference exists in another domain.
  throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404);
}

function toPlanIds(items: readonly CreateCommerceOrderItem[]): string[] {
  for (const item of items) {
    if (!MEMBERSHIP_PLAN_ID_PATTERN.test(item.itemRef)) invalidItemReference();
    if (item.groupWorkspaceId !== undefined) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(item.groupWorkspaceId) ||
          item.quantity < 1 || item.quantity > 500) {
        throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
      }
    } else if (item.quantity !== 1) {
      // Personal memberships remain a single-seat purchase.
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
    }
  }
  return items.map((item) => item.itemRef);
}

/**
 * Resolve one immutable order item from W07's D1-01 membership database:
 * membership plans and single-article ArticleOffers are both stored there.
 * D1-04 finance remains the authority for order/payment facts and receives the
 * immutable OrderLine snapshot; it is never used for catalog reads.
 * This function performs no writes, provider requests, order creation or
 * entitlement changes; unsupported item families fail closed.
 */
export async function resolveCommerceOrderItems(
  membershipDb: W07WebhookPostgresPool,
  // Retained for the order pipeline's dual-pool call shape; catalog reads never use D1-04.
  _financeDb: W07WebhookPostgresPool,
  input: unknown,
  buyerMarketCode?: string,
): Promise<ResolvedCommerceOrderItems> {
  const validated = validateCreateCommerceOrderRequest(input);
  if (!validated.ok) {
    throw new SubscriptionRuntimeError(validated.error.code, validated.error.status);
  }
  // Beta paid-membership fulfillment is intentionally a single subscription
  // per Order. Reject multi-plan carts here rather than charging successfully
  // and discovering after the signed webhook that the fulfillment contract
  // cannot atomically authorize every line.
  if (validated.value.items.length !== 1) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }

  const firstItem = validated.value.items[0]!;
  if (ARTICLE_OFFER_ID_PATTERN.test(firstItem.itemRef)) {
    if (firstItem.groupWorkspaceId !== undefined || firstItem.selectedAmountMinor !== undefined || (buyerMarketCode !== undefined && !isCatalogMarketCode(buyerMarketCode))) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
    }
    if (firstItem.quantity !== 1) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
    let result: { rows: Record<string, unknown>[]; rowCount?: number | null };
    try {
      result = await membershipDb.query<Record<string, unknown>>(
      'SELECT o.offer_id, o.content_id, o.creator_id, o.current_version, o.status, ' +
      'v.offer_version, v.content_version, v.price_minor::double precision AS price_minor, ' +
      'v.currency, v.territory_codes_json, v.ip_id, v.ip_authority_snapshots_json, v.rights_decision_id, v.rights_decision_version, v.price_decision_ref ' +
      'FROM article_offers o JOIN article_offer_versions v ' +
      'ON v.offer_id=o.offer_id AND v.offer_version=o.current_version ' +
      'WHERE o.offer_id=$1 AND o.status=\'ACTIVE\' LIMIT 2',
      [firstItem.itemRef],
      );
    } catch {
      throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
    }
    if (result.rows.length !== 1) invalidItemReference();
    const row = result.rows[0]!;
    let territories: unknown;
    let ipAuthoritySnapshots: unknown;
    try {
      territories = JSON.parse(String(row.territory_codes_json)) as unknown;
      ipAuthoritySnapshots = JSON.parse(String(row.ip_authority_snapshots_json)) as unknown;
    } catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500); }
    if (typeof row.offer_id !== 'string' || row.offer_id !== firstItem.itemRef ||
        typeof row.content_id !== 'string' || !row.content_id.trim() ||
        typeof row.creator_id !== 'string' || !row.creator_id.trim() ||
        !Number.isSafeInteger(row.current_version) || Number(row.current_version) < 1 ||
        Number(row.offer_version) !== Number(row.current_version) ||
        typeof row.content_version !== 'string' || !row.content_version.trim() ||
        typeof row.ip_id !== 'string' || !row.ip_id.trim() ||
        !Array.isArray(ipAuthoritySnapshots) || ipAuthoritySnapshots.length !== (Array.isArray(territories) ? territories.length : -1) ||
        !ipAuthoritySnapshots.every((entry: unknown) => {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
          const item = entry as Record<string, unknown>;
          if (typeof item.territory !== 'string' || !item.snapshot || typeof item.snapshot !== 'object' || Array.isArray(item.snapshot)) return false;
          const snapshot = item.snapshot as Record<string, unknown>;
          const ip = snapshot.ip;
          return !!ip && typeof ip === 'object' && !Array.isArray(ip) &&
            (ip as Record<string, unknown>).ipId === row.ip_id && snapshot.disputeOpen === false;
        }) ||
        !Number.isSafeInteger(row.price_minor) || Number(row.price_minor) < 1 || Number(row.price_minor) > 2_147_483_647 ||
        typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency) ||
        !Array.isArray(territories) || territories.length < 1 || territories.length > 50 ||
        !territories.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || isCatalogMarketCode(code))) ||
        new Set(territories).size !== territories.length ||
        (buyerMarketCode !== undefined && !territories.includes(buyerMarketCode) && !territories.includes(buyerMarketCode.split('-')[0]) && !territories.includes('WORLDWIDE')) ||
        typeof row.rights_decision_id !== 'string' || !row.rights_decision_id.trim() ||
        !Number.isSafeInteger(row.rights_decision_version) || Number(row.rights_decision_version) < 1 ||
        (row.price_decision_ref !== null && typeof row.price_decision_ref !== 'string')) {
      invalidItemReference();
    }
    const price = Number(row.price_minor);
    const snapshot = {
      offerId: row.offer_id,
      offerVersion: Number(row.offer_version),
      contentId: row.content_id,
      contentVersion: row.content_version,
      creatorId: row.creator_id,
      ipId: row.ip_id,
      ipAuthoritySnapshots,
      sellerRole: 'CREATOR',
      sellerId: row.creator_id,
      entitlementKey: 'content.purchase',
      sourceType: 'SINGLE_CONTENT_PURCHASE',
      priceMinor: price,
      currency: row.currency,
      territoryCodes: [...territories as string[]].sort(),
      ...(buyerMarketCode ? { territory: buyerMarketCode } : {}),
      rightsDecisionId: row.rights_decision_id,
      rightsDecisionVersion: Number(row.rights_decision_version),
      priceDecisionRef: row.price_decision_ref,
    };
    const itemSnapshotJson = JSON.stringify(snapshot);
    if (new TextEncoder().encode(itemSnapshotJson).byteLength > MAX_ITEM_SNAPSHOT_BYTES) {
      throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
    }
    return {
      currency: row.currency,
      items: [{ itemType: 'SINGLE_ARTICLE', itemRef: String(row.offer_id),
        itemVersion: String(row.offer_version), quantity: 1,
        unitAmountMinor: price, currency: String(row.currency), itemSnapshotJson }],
    };
  }
  const planIds = toPlanIds(validated.value.items);
  const plans = await resolvePurchasableMembershipPlanOffers(membershipDb, planIds);
  const planById = new Map<string, (typeof plans)[number]>();
  for (const plan of plans) planById.set(plan.planId, plan);
  const resolved: ResolvedCommerceOrderItem[] = [];

  for (const item of validated.value.items) {
    const plan = planById.get(item.itemRef);
    if (!plan || plan.status !== 'ACTIVE' || plan.visibility !== 'PUBLIC') {
      throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404);
    }

    const priceMode = plan.priceMode ?? 'FIXED';
    let unitAmountMinor: number;
    let snapshot: Record<string, unknown>;
    if (priceMode === 'FIXED') {
      if (item.selectedAmountMinor !== undefined ||
          !Number.isSafeInteger(plan.priceMinor) || (plan.priceMinor as number) < 1) {
        throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
      }
      unitAmountMinor = plan.priceMinor as number;
      snapshot = {
        planId: plan.planId,
        planVersion: plan.planVersion,
        creatorId: plan.creatorId,
        sellerRole: 'CREATOR',
        sellerId: plan.creatorId,
        name: plan.name,
        tier: plan.tier,
        billingInterval: plan.billingInterval,
        trialPeriodDays: plan.trialPeriodDays ?? 0,
        priceMinor: unitAmountMinor,
        priceMode: 'FIXED',
        offerKind: plan.offerKind ?? 'STANDARD',
        foundingCapacity: plan.foundingCapacity ?? null,
        currency: plan.currency,
        benefits: plan.benefits,
      };
    } else if (priceMode === 'FLEXIBLE') {
      const minimum = plan.minimumPriceMinor;
      const suggested = plan.suggestedPriceMinor;
      const maximum = plan.maximumPriceMinor;
      const selected = item.selectedAmountMinor;
      if (
        plan.priceMinor !== null ||
        !Number.isSafeInteger(minimum) || !Number.isSafeInteger(suggested) || !Number.isSafeInteger(maximum) ||
        (minimum as number) < 1 || (suggested as number) < (minimum as number) ||
        (maximum as number) < (suggested as number) || (maximum as number) > 2_147_483_647 ||
        !Number.isSafeInteger(selected) || (selected as number) < (minimum as number) ||
        (selected as number) > (maximum as number)
      ) {
        throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
      }
      unitAmountMinor = selected as number;
      snapshot = {
        planId: plan.planId,
        planVersion: plan.planVersion,
        creatorId: plan.creatorId,
        sellerRole: 'CREATOR',
        sellerId: plan.creatorId,
        name: plan.name,
        tier: plan.tier,
        billingInterval: plan.billingInterval,
        trialPeriodDays: plan.trialPeriodDays ?? 0,
        priceMinor: null,
        priceMode: 'FLEXIBLE',
        minimumPriceMinor: minimum,
        suggestedPriceMinor: suggested,
        maximumPriceMinor: maximum,
        selectedAmountMinor: unitAmountMinor,
        offerKind: plan.offerKind ?? 'STANDARD',
        foundingCapacity: plan.foundingCapacity ?? null,
        currency: plan.currency,
        benefits: plan.benefits,
      };
    } else {
      throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
    }
    if (item.groupWorkspaceId !== undefined) {
      // Group purchases sell one creator membership period per authorized workspace seat.
      // Founding caps and free trials remain personal-plan semantics and are not admitted here.
      if ((plan.offerKind ?? 'STANDARD') !== 'STANDARD' || (plan.trialPeriodDays ?? 0) !== 0) {
        throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
      }
      snapshot = {
        ...snapshot,
        groupSeatPurchase: {
          version: 1,
          groupWorkspaceId: item.groupWorkspaceId,
          seatCount: item.quantity,
        },
      };
    }
    const itemSnapshotJson = JSON.stringify(snapshot);
    if (new TextEncoder().encode(itemSnapshotJson).byteLength > MAX_ITEM_SNAPSHOT_BYTES) {
      throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
    }

    resolved.push({
      itemType: 'MEMBERSHIP_PLAN',
      itemRef: plan.planId,
      itemVersion: String(plan.planVersion),
      quantity: item.quantity,
      unitAmountMinor,
      currency: plan.currency,
      itemSnapshotJson,
    });
  }

  const currency = resolved[0]?.currency;
  if (!currency || resolved.some((item) => item.currency !== currency)) {
    // One Order has one explicit currency; do not silently convert or aggregate
    // different currencies using an implicit exchange rate.
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400);
  }

  return { currency, items: resolved };
}
