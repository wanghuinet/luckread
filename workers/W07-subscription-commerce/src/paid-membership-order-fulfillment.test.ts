import { describe, expect, it } from 'vitest';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import {
  fulfillPaidMembershipOrder,
  PaidMembershipPurchaseFulfillmentError,
} from './paid-membership-order-fulfillment.js';

type FakeState = {
  order: Record<string, unknown> | null;
  lines: Array<Record<string, unknown>>;
  plan: Record<string, unknown> | null;
  subscriptions: Map<string, Record<string, unknown>>;
  insertCount: number;
  gift: Record<string, unknown> | null;
};

function fakeFinancePool(state: FakeState): W07WebhookPostgresPool {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
      if (sql.includes('FROM payments AS p')) {
        const rows = state.order ? [{ ...state.order }] as Row[] : [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM order_lines WHERE order_id = $1')) {
        const rows = state.lines.map((line) => ({ ...line })) as Row[];
        return { rows, rowCount: rows.length };
      }
      throw new Error('Unexpected W07 finance PostgreSQL query: ' + sql);
    },
    async connect() { throw new Error('finance read path does not open a transaction'); },
  };
}

function fakeMembershipPool(state: FakeState): W07WebhookPostgresPool {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) {
      if (sql.includes('FROM membership_gifts')) {
        const rows = state.gift ? [{ ...state.gift }] as Row[] : [];
        return { rows, rowCount: rows.length };
      }
      if (sql.includes('FROM membership_plans AS p')) {
        return { rows: state.plan ? [{ ...state.plan }] as Row[] : [], rowCount: state.plan ? 1 : 0 };
      }
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        const row = state.subscriptions.get(String(values[0]));
        return { rows: row ? [{ ...row }] as Row[] : [], rowCount: row ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO membership_subscriptions')) {
        const [subscriptionId, subscriberId, planIdValue, planVersion, creatorId,
          periodStart, currentPeriodStart, periodEnd, entitlementSnapshotRef, createdAt, updatedAt] =
          values as [string, string, string, number, string, string, string, string, string, string, string];
        if (state.subscriptions.has(subscriptionId)) {
          return { rows: [] as Row[], rowCount: 0 };
        }
        state.subscriptions.set(subscriptionId, {
          subscription_id: subscriptionId,
          subscriber_id: subscriberId,
          plan_id: planIdValue,
          plan_version: planVersion,
          creator_id: creatorId,
          status: 'ACTIVE',
          started_at: periodStart,
          current_period_start: currentPeriodStart,
          current_period_end: periodEnd,
          cancel_at: null,
          entitlement_snapshot_ref: entitlementSnapshotRef,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        state.insertCount += 1;
        return { rows: [{ subscription_id: subscriptionId }] as Row[], rowCount: 1 };
      }
      throw new Error('Unexpected W07 membership PostgreSQL query: ' + sql);
    },
    async connect() { throw new Error('membership insert path does not open a transaction'); },
  };
}

const planId = 'plan_' + 'a'.repeat(64);
const orderConfirmedAt = '2026-10-29T10:00:00.000Z';
const benefits = ['member-posts'];

function fixture(overrides: {
  order?: Partial<Record<string, unknown>>;
  line?: Partial<Record<string, unknown>>;
  plan?: Partial<Record<string, unknown>> | null;
  lines?: Array<Record<string, unknown>>;
  gift?: Record<string, unknown> | null;
} = {}) {
  const snapshot = {
    planId,
    planVersion: 1,
    creatorId: 'creator_1',
    name: 'Supporter',
    tier: 'supporter',
    billingInterval: 'MONTHLY',
    priceMinor: 500,
    priceMode: 'FIXED',
    minimumPriceMinor: null,
    suggestedPriceMinor: null,
    maximumPriceMinor: null,
    selectedAmountMinor: 500,
    offerKind: 'STANDARD',
    foundingCapacity: null,
    chargedAmountMinor: 500,
    currency: 'USD',
    benefits,
  };
  const baseLine = {
    order_line_id: 'line_01',
    item_type: 'MEMBERSHIP_PLAN',
    item_ref: planId,
    item_version: '1',
    quantity: 1,
    unit_amount_minor: 500,
    line_total_minor: 500,
    item_snapshot_json: JSON.stringify(snapshot),
    ...overrides.line,
  };
  const state: FakeState = {
    order: {
      payment_id: 'pay_' + 'b'.repeat(26),
      order_id: 'ord_purchase_01',
      customer_id: 'user_1',
      provider: 'hyperswitch',
      merchant_id: 'merchant_1',
      payment_status: 'succeeded',
      amount_minor: 500,
      payment_currency: 'USD',
      order_status: 'CONFIRMED',
      order_currency: 'USD',
      total_minor: 500,
      confirmed_at: orderConfirmedAt,
      ...overrides.order,
    },
    lines: overrides.lines ?? [baseLine],
    plan: overrides.plan === null ? null : {
      plan_id: planId,
      owner_type: 'CREATOR',
      owner_id: 'creator_1',
      plan_version: 1,
      name: 'Supporter',
      tier: 'supporter',
      billing_interval: 'MONTHLY',
      price_minor: 500,
      price_mode: 'FIXED',
      minimum_price_minor: null,
      suggested_price_minor: null,
      maximum_price_minor: null,
      offer_kind: 'STANDARD',
      founding_capacity: null,
      currency: 'USD',
      benefits_json: JSON.stringify(benefits),
      ...overrides.plan,
    },
    subscriptions: new Map(),
    insertCount: 0,
    gift: overrides.gift ?? null,
  };
  const financePool = fakeFinancePool(state);
  const membershipPool = fakeMembershipPool(state);
  const env = {
    W07_DATABASE_DRIVER: 'neon',
    W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
    W06_GOVERNANCE: {
      fetch: async (input: RequestInfo | URL) => {
        const request = input instanceof Request ? input : new Request(input);
        const body = await request.json() as Record<string, unknown>;
        return Response.json({ data: {
          verified: true, decisionId: 'rights_decision_01', requestVersion: 4,
          workRef: 'content_article_01', contentVersion: 12, licensorRef: 'creator_1',
          useCase: 'SINGLE_ARTICLE_SALE', territoryCode: body.territoryCode,
        } });
      },
    },
  };
  return {
    env,
    state,
    dependencies: {
      getFinancePostgresPool: () => financePool,
      getMembershipPostgresPool: () => membershipPool,
      createGrant: async () => ({} as never),
    },
  };
}

describe('paid membership order fulfillment', () => {
  it('does not create a purchaser subscription for a marked gift order', async () => {
    const f = fixture({
      line: { item_snapshot_json: JSON.stringify({
        planId, planVersion: 1, creatorId: 'creator_1', name: 'Supporter', tier: 'supporter',
        billingInterval: 'MONTHLY', priceMinor: 500, priceMode: 'FIXED', minimumPriceMinor: null,
        suggestedPriceMinor: null, maximumPriceMinor: null, selectedAmountMinor: 500,
        offerKind: 'STANDARD', foundingCapacity: null, chargedAmountMinor: 500, currency: 'USD',
        benefits, membershipGift: { version: 1 },
      }) },
      gift: { gift_id: 'gift_1', plan_id: planId, plan_version: 1, owner_id: 'creator_1', status: 'READY' },
    });
    await expect(fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies))
      .resolves.toEqual({ outcome: 'NOT_APPLICABLE', fulfilledCount: 0 });
    expect(f.state.insertCount).toBe(0);
    expect(f.state.subscriptions.size).toBe(0);
  });

  it('fails closed instead of granting a marked gift order when gift persistence is missing', async () => {
    const f = fixture({
      line: { item_snapshot_json: JSON.stringify({
        planId, planVersion: 1, creatorId: 'creator_1', name: 'Supporter', tier: 'supporter',
        billingInterval: 'MONTHLY', priceMinor: 500, priceMode: 'FIXED', minimumPriceMinor: null,
        suggestedPriceMinor: null, maximumPriceMinor: null, selectedAmountMinor: 500,
        offerKind: 'STANDARD', foundingCapacity: null, chargedAmountMinor: 500, currency: 'USD',
        benefits, membershipGift: { version: 1 },
      }) },
    });
    await expect(fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies))
      .rejects.toBeInstanceOf(PaidMembershipPurchaseFulfillmentError);
    expect(f.state.insertCount).toBe(0);
    expect(f.state.subscriptions.size).toBe(0);
  });
  it('activates only the subscription tied to a confirmed, successful order and immutable plan snapshot', async () => {
    const f = fixture();
    const result = await fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies);

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 });
    expect(f.state.insertCount).toBe(1);
    const [row] = [...f.state.subscriptions.values()];
    expect(row).toMatchObject({
      subscriber_id: 'user_1',
      plan_id: planId,
      plan_version: 1,
      creator_id: 'creator_1',
      status: 'ACTIVE',
      started_at: orderConfirmedAt,
      current_period_start: orderConfirmedAt,
      current_period_end: '2026-11-29T10:00:00.000Z',
      entitlement_snapshot_ref: 'commerce-order:ord_purchase_01:line:line_01',
    });
  });

  it('replays the same paid order without duplicate subscriptions or reactivating a later cancellation', async () => {
    const f = fixture();
    const paymentId = 'pay_' + 'b'.repeat(26);
    await fulfillPaidMembershipOrder(f.env, paymentId, 'merchant_1', f.dependencies);
    const [subscriptionId, row] = [...f.state.subscriptions.entries()][0]!;
    row.status = 'CANCELED';
    // Later renewal, cancellation, or plan change may have altered mutable
    // fields. Replaying the original purchase must converge without resetting
    // the current status, plan version or billing period.
    row.plan_id = 'plan_' + 'c'.repeat(64);
    row.plan_version = 2;
    row.current_period_start = '2026-11-29T10:00:00.000Z';
    row.current_period_end = '2026-12-29T10:00:00.000Z';

    const replay = await fulfillPaidMembershipOrder(f.env, paymentId, 'merchant_1', f.dependencies);
    expect(replay).toEqual({ outcome: 'ALREADY_APPLIED', fulfilledCount: 1 });
    expect(f.state.insertCount).toBe(1);
    expect(f.state.subscriptions.get(subscriptionId)?.status).toBe('CANCELED');
  });

  it('fails closed when either Neon finance or membership pool is unavailable', async () => {
    const f = fixture();
    const missingFinance = {
      ...f.dependencies,
      getFinancePostgresPool: () => undefined,
    };
    await expect(
      fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', missingFinance),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(f.state.insertCount).toBe(0);

    const missingMembership = {
      ...f.dependencies,
      getMembershipPostgresPool: () => undefined,
    };
    await expect(
      fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', missingMembership),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(f.state.insertCount).toBe(0);
  });

  it('fails closed for an unpaid or amount-mismatched order before touching D1-01', async () => {
    for (const order of [
      { payment_status: 'processing' },
      { amount_minor: 499 },
      { payment_currency: 'EUR' },
      { order_status: 'CANCELLED' },
      { order_status: 'PROCESSING' },
      { confirmed_at: null },
    ]) {
      const f = fixture({ order });
      await expect(
        fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies),
      ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(f.state.insertCount).toBe(0);
    }
  });

  it('does not activate against a changed or mismatched immutable membership offer', async () => {
    const cases = [
      fixture({ line: { item_version: '2' } }),
      fixture({ line: { unit_amount_minor: 700 } }),
      fixture({ plan: { price_minor: 700 } }),
      fixture({ plan: { owner_id: 'creator_2' } }),
      fixture({ plan: { benefits_json: '["other-benefit"]' } }),
      fixture({ line: { quantity: 2 } }),
      fixture({ line: { line_total_minor: 0 } }),
    ];
    for (const f of cases) {
      await expect(
        fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies),
      ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(f.state.insertCount).toBe(0);
    }
  });

  it('grants exact content-scoped access only from a verified paid single-article order snapshot', async () => {
    const offerId = 'aof_' + 'd'.repeat(64);
    const contentId = 'content_article_01';
    const snapshot = {
      offerId, offerVersion: 3, contentId, contentVersion: '12',
      creatorId: 'creator_1', sellerRole: 'CREATOR', sellerId: 'creator_1',
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      priceMinor: 1200, currency: 'USD', territoryCodes: ['US'],
      rightsDecisionId: 'rights_decision_01', rightsDecisionVersion: 4,
      priceDecisionRef: null,
      luckreadMarketAdmission: { marketCode: 'US-CA', productType: 'PAID_ARTICLE', buyerMarketResolution: {
        marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION', evidenceStatus: 'SERVER_RESOLVED', resolvedAt: orderConfirmedAt,
      } },
    };
    const f = fixture({
      order: { amount_minor: 1200, total_minor: 1200 },
      line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '3',
        unit_amount_minor: 1200, line_total_minor: 1200,
        item_snapshot_json: JSON.stringify(snapshot),
      },
    });
    const grants: Array<Record<string, unknown>> = [];
    const result = await fulfillPaidMembershipOrder(
      f.env, 'pay_' + 'b'.repeat(26), 'merchant_1',
      { ...f.dependencies, createGrant: async (_pool, grant) => { grants.push(grant); return {} as never; } },
    );
    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      subjectId: 'user_1', beneficiaryId: 'user_1',
      ownerType: 'CREATOR', ownerId: 'creator_1',
      sourceType: 'SINGLE_CONTENT_PURCHASE',
      sourceId: 'commerce-order:ord_purchase_01:line:line_01',
      grantId: 'grant_918e9eac3a8f89c263f05ad2e3ba04eeec850fe038ff5fdf4476985e2b47c89f',
      planId: null, offerId, sourceVersion: 3,
      entitlementKey: 'content.purchase',
      resourceScopeType: 'CONTENT', resourceScopeId: contentId,
      effectiveAt: orderConfirmedAt, expiresAt: null, status: 'ACTIVE',
      correlationId: 'payment:pay_' + 'b'.repeat(26),
    });
  });

  it('fails closed for malformed, mismatched or mixed single-article fulfillment snapshots', async () => {
    const offerId = 'aof_' + 'd'.repeat(64);
    const valid = {
      offerId, offerVersion: 1, contentId: 'content_article_01', contentVersion: '12',
      creatorId: 'creator_1', sellerRole: 'CREATOR', sellerId: 'creator_1',
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      priceMinor: 1200, currency: 'USD', territoryCodes: ['SG'],
      rightsDecisionId: 'rights_decision_01', rightsDecisionVersion: 1, priceDecisionRef: null,
      luckreadMarketAdmission: { marketCode: 'SG', productType: 'PAID_ARTICLE', buyerMarketResolution: {
        marketCode: 'SG', evidenceType: 'EDGE_GEOLOCATION', evidenceStatus: 'SERVER_RESOLVED', resolvedAt: orderConfirmedAt,
      } },
    };
    const cases = [
      fixture({ order: { amount_minor: 1200, total_minor: 1200 }, line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '1', unit_amount_minor: 1200,
        line_total_minor: 1200, item_snapshot_json: JSON.stringify({ ...valid, sellerId: 'creator_2' }),
      } }),
      fixture({ order: { amount_minor: 1200, total_minor: 1200 }, line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '1', unit_amount_minor: 1200,
        line_total_minor: 1200, item_snapshot_json: JSON.stringify({ ...valid, rightsDecisionId: '' }),
      } }),
      fixture({ order: { amount_minor: 1200, total_minor: 1200 }, line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '2', unit_amount_minor: 1200,
        line_total_minor: 1200, item_snapshot_json: JSON.stringify(valid),
      } }),
      fixture({ order: { amount_minor: 1200, total_minor: 1200 }, line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '1', unit_amount_minor: 1200,
        line_total_minor: 1200, item_snapshot_json: JSON.stringify({ ...valid, luckreadMarketAdmission: {
          marketCode: 'US', buyerMarketResolution: { marketCode: 'SG', evidenceType: 'EDGE_GEOLOCATION', evidenceStatus: 'SERVER_RESOLVED', resolvedAt: orderConfirmedAt },
        } }),
      } }),
      fixture({ order: { amount_minor: 1200, total_minor: 1200 }, line: {
        item_type: 'SINGLE_ARTICLE', item_ref: offerId, item_version: '1', unit_amount_minor: 1200,
        line_total_minor: 1200, item_snapshot_json: JSON.stringify({ ...valid, luckreadMarketAdmission: {
          marketCode: 'SG', productType: 'PAID_ARTICLE', buyerMarketDeclaration: {
            marketCode: 'SG', evidenceType: 'BUYER_DECLARATION', evidenceStatus: 'DECLARED_UNVERIFIED', resolvedAt: orderConfirmedAt,
          },
        } }),
      } }),
    ];
    for (const f of cases) {
      let grantCount = 0;
      await expect(fulfillPaidMembershipOrder(
        f.env, 'pay_' + 'b'.repeat(26), 'merchant_1',
        { ...f.dependencies, createGrant: async () => { grantCount += 1; return {} as never; } },
      )).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
      expect(grantCount).toBe(0);
    }
  });

  it('does not create a membership subscription for orders with no membership-plan lines', async () => {
    const f = fixture({
      line: { item_type: 'DIGITAL_GOOD' },
    });
    const result = await fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies);

    expect(result).toEqual({ outcome: 'NOT_APPLICABLE', fulfilledCount: 0 });
    expect(f.state.insertCount).toBe(0);
  });

  it('does not partially fulfill a paid order containing a membership and another item family', async () => {
    const f = fixture({
      order: {
        amount_minor: 750,
        total_minor: 750,
      },
      lines: [
        {
          order_line_id: 'line_01',
          item_type: 'MEMBERSHIP_PLAN',
          item_ref: planId,
          item_version: '1',
          quantity: 1,
          unit_amount_minor: 500,
          line_total_minor: 500,
          item_snapshot_json: JSON.stringify({
            planId, planVersion: 1, creatorId: 'creator_1', name: 'Supporter',
            tier: 'supporter', billingInterval: 'MONTHLY', priceMinor: 500,
            currency: 'USD', benefits,
          }),
        },
        {
          order_line_id: 'line_02',
          item_type: 'DIGITAL_GOOD',
          item_ref: 'digital_good_1',
          item_version: '1',
          quantity: 1,
          unit_amount_minor: 250,
          line_total_minor: 250,
          item_snapshot_json: JSON.stringify({ itemId: 'digital_good_1' }),
        },
      ],
    });

    await expect(
      fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(f.state.insertCount).toBe(0);
  });

  it('does not partially fulfill an order with multiple membership lines', async () => {
    const f = fixture({ lines: [
      {
        order_line_id: 'line_01', item_type: 'MEMBERSHIP_PLAN', item_ref: planId, item_version: '1',
        quantity: 1, unit_amount_minor: 500, line_total_minor: 250,
        item_snapshot_json: JSON.stringify({ planId, planVersion: 1, creatorId: 'creator_1', name: 'Supporter', tier: 'supporter', billingInterval: 'MONTHLY', priceMinor: 500, currency: 'USD', benefits }),
      },
      {
        order_line_id: 'line_02', item_type: 'MEMBERSHIP_PLAN', item_ref: planId, item_version: '1',
        quantity: 1, unit_amount_minor: 500, line_total_minor: 250,
        item_snapshot_json: JSON.stringify({ planId, planVersion: 1, creatorId: 'creator_1', name: 'Supporter', tier: 'supporter', billingInterval: 'MONTHLY', priceMinor: 500, currency: 'USD', benefits }),
      },
    ] });

    await expect(
      fulfillPaidMembershipOrder(f.env, 'pay_' + 'b'.repeat(26), 'merchant_1', f.dependencies),
    ).rejects.toBeInstanceOf(PaidMembershipPurchaseFulfillmentError);
    expect(f.state.insertCount).toBe(0);
  });
  it('fails closed when a deterministic subscription lineage has a different creator identity', async () => {
    const f = fixture();
    const paymentId = 'pay_' + 'b'.repeat(26);
    await fulfillPaidMembershipOrder(f.env, paymentId, 'merchant_1', f.dependencies);
    const [subscriptionId, row] = [...f.state.subscriptions.entries()][0]!;
    row.creator_id = 'creator_attacker';

    await expect(
      fulfillPaidMembershipOrder(f.env, paymentId, 'merchant_1', f.dependencies),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(f.state.insertCount).toBe(1);
    expect(f.state.subscriptions.get(subscriptionId)?.creator_id).toBe('creator_attacker');
  });

});
