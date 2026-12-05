import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { fulfillPaidMembershipOrder, reconcilePaidSubscriptionEntitlementGrant } from './paid-membership-order-fulfillment.js'

const paymentId = 'pay_' + 'b'.repeat(26)
const merchantId = 'merchant_1'
const orderId = 'ord_purchase_01'
const lineId = 'line_01'
const subscriberId = 'user_1'
const creatorId = 'creator_1'
const targetPlanId = 'plan_' + 'a'.repeat(64)
const previousPlanId = 'plan_' + 'c'.repeat(64)
const attemptId = 'suca_' + 'd'.repeat(64)
const orderConfirmedAt = '2026-11-18T12:00:00.000Z'
const currentPeriodStart = '2026-11-01T12:00:00.000Z'
const currentPeriodEnd = '2026-12-01T12:00:00.000Z'
const attemptUpdatedAt = '2026-11-18T11:00:00.000Z'
const expiresAt = '2026-11-18T13:00:00.000Z'
const benefits = ['Member posts']

function snapshot(subscriptionChange?: Record<string, unknown>) {
  return {
    planId: targetPlanId,
    planVersion: 2,
    creatorId,
    name: 'Supporter',
    tier: 'supporter',
    billingInterval: 'MONTHLY',
    priceMinor: 500,
    chargedAmountMinor: subscriptionChange ? 300 : 500,
    currency: 'USD',
    benefits,
    ...(subscriptionChange ? { subscriptionChange } : {}),
  }
}

function paidOrder(totalMinor: number) {
  return {
    payment_id: paymentId,
    order_id: orderId,
    customer_id: subscriberId,
    provider: 'hyperswitch',
    merchant_id: merchantId,
    payment_status: 'succeeded',
    amount_minor: totalMinor,
    payment_currency: 'USD',
    order_status: 'CONFIRMED',
    order_currency: 'USD',
    total_minor: totalMinor,
    confirmed_at: orderConfirmedAt,
  }
}

function orderLine(itemSnapshot: Record<string, unknown>, unitAmount: number) {
  return {
    order_line_id: lineId,
    item_type: 'MEMBERSHIP_PLAN',
    item_ref: targetPlanId,
    item_version: '2',
    quantity: 1,
    unit_amount_minor: unitAmount,
    line_total_minor: unitAmount,
    item_snapshot_json: JSON.stringify(itemSnapshot),
  }
}

function planRow() {
  return {
    plan_id: targetPlanId,
    owner_type: 'CREATOR',
    owner_id: creatorId,
    plan_version: 2,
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
  }
}

function nativePool(
  queryHandler: (sql: string, values: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>,
  connect?: () => Promise<W07WebhookPostgresClient>,
) {
  const query = vi.fn((sql: string, values: unknown[] = []) => queryHandler(sql, values))
  return {
    pool: {
      query,
      connect: vi.fn(connect),
    } as unknown as W07WebhookPostgresPool,
    query,
  }
}

function envFixture() {
  const auditFetch = vi.fn(async (request: Request) => {
    const body = await request.json() as Record<string, unknown>
    return new Response(JSON.stringify({
      eventId: body.eventId,
      action: 'subscription.plan_upgraded',
      targetType: 'Subscription',
      targetId: body.subscriptionId,
    }), { status: 201 })
  })
  const env = {
    W07_DATABASE_DRIVER: 'neon',
    W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
    W06_GOVERNANCE: { fetch: auditFetch } as unknown as Fetcher,
  }
  return { env, auditFetch }
}

describe('native PostgreSQL paid membership order fulfillment', () => {
  it('creates a first paid subscription with separate D1-04 finance and D1-01 Neon pools', async () => {
    const offer = snapshot()
    const line = orderLine(offer, 500)
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(500)], rowCount: 1 }
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 }
      throw new Error('unexpected finance query')
    })

    let insertedRow: Record<string, unknown> | null = null
    let subscriptionReadCount = 0
    const membership = nativePool(async (sql, values) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 }
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        subscriptionReadCount += 1
        return { rows: insertedRow ? [insertedRow] : [], rowCount: insertedRow ? 1 : 0 }
      }
      if (sql.includes('INSERT INTO membership_subscriptions')) {
        const [subscriptionId, sub, planId, version, creator, startedAt, periodStart, periodEnd, entitlementRef] = values
        insertedRow = {
          subscription_id: subscriptionId,
          subscriber_id: sub,
          plan_id: planId,
          plan_version: version,
          creator_id: creator,
          status: 'ACTIVE',
          started_at: startedAt,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          entitlement_snapshot_ref: entitlementRef,
        }
        return { rows: [{ subscription_id: subscriptionId as string }], rowCount: 1 }
      }
      throw new Error('unexpected membership query')
    })

    const { env } = envFixture()
    const createGrant = vi.fn(async () => ({} as never))
    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant,
    })

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 })
    expect(finance.query).toHaveBeenCalledTimes(2)
    expect(finance.query.mock.calls[0]?.[0]).toContain('p.amount_minor::double precision')
    expect(finance.query.mock.calls[0]?.[1]).toEqual([paymentId, merchantId])
    expect(membership.query).toHaveBeenCalledTimes(4)
    expect(membership.query.mock.calls[2]?.[0]).toContain('ON CONFLICT (subscription_id) DO NOTHING RETURNING subscription_id')
    expect(membership.query.mock.calls[2]?.[1]).toEqual(expect.arrayContaining([subscriberId, targetPlanId, creatorId]))
    expect(subscriptionReadCount).toBe(2)
    expect(createGrant).toHaveBeenCalledWith(membership.pool, expect.objectContaining({
      subjectId: subscriberId,
      beneficiaryId: subscriberId,
      ownerType: 'CREATOR',
      ownerId: creatorId,
      sourceType: 'SUBSCRIPTION',
      planId: targetPlanId,
      sourceVersion: 2,
      entitlementKey: 'creator.membership',
      resourceScopeType: 'CREATOR',
      resourceScopeId: creatorId,
      effectiveAt: orderConfirmedAt,
      status: 'ACTIVE',
    }), orderConfirmedAt)
  })

  it('applies a paid plan upgrade with one PostgreSQL transaction before the W06 audit', async () => {
    const change = {
      kind: 'PLAN_UPGRADE',
      attemptId,
      subscriberId,
      subscriptionId: 'sub_upgrade_01',
      expectedSubscriptionVersion: 4,
      expectedPlanId: previousPlanId,
      expectedPlanVersion: 1,
      targetPlanId,
      targetPlanVersion: 2,
      currentPeriodStart,
      currentPeriodEnd,
      expiresAt,
    }
    const offer = snapshot(change)
    const line = orderLine(offer, 300)
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(300)], rowCount: 1 }
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 }
      throw new Error('unexpected finance query')
    })
    const attempt = {
      attempt_id: attemptId,
      subscriber_id: subscriberId,
      subscription_id: 'sub_upgrade_01',
      expected_subscription_version: 4,
      expected_plan_id: previousPlanId,
      expected_plan_version: 1,
      target_plan_id: targetPlanId,
      target_plan_version: 2,
      current_period_start: currentPeriodStart,
      current_period_end: currentPeriodEnd,
      order_id: orderId,
      status: 'PENDING_PAYMENT',
      expires_at: expiresAt,
      updated_at: attemptUpdatedAt,
    }
    const subscription = {
      subscription_id: 'sub_upgrade_01',
      subscriber_id: subscriberId,
      plan_id: previousPlanId,
      plan_version: 1,
      creator_id: creatorId,
      status: 'ACTIVE',
      current_period_start: currentPeriodStart,
      current_period_end: currentPeriodEnd,
      cancel_at: null,
      entitlement_snapshot_ref: 'commerce-order:original:line:original',
      updated_at: '2026-11-18T10:00:00.000Z',
      version: 4,
    }
    const calls: Array<{ sql: string; values: unknown[] }> = []
    const membership = nativePool(async (sql, values) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 }
      if (sql.includes('FROM membership_subscription_plan_change_attempts WHERE attempt_id = $1 LIMIT 1')) return { rows: [attempt], rowCount: 1 }
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 AND subscriber_id = $2 LIMIT 1')) return { rows: [subscription], rowCount: 1 }
      throw new Error('unexpected membership pool query: ' + sql)
    }, async () => ({
      query: vi.fn(async (sql: string, values: unknown[] = []) => {
        calls.push({ sql, values })
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: null }
        if (sql.includes('UPDATE membership_subscriptions SET plan_id')) return { rows: [{ subscription_id: subscription.subscription_id }], rowCount: 1 }
        if (sql.includes("UPDATE membership_subscription_plan_change_attempts SET status = 'APPLIED'")) return { rows: [{ attempt_id: attemptId }], rowCount: 1 }
        throw new Error('unexpected transaction SQL')
      }),
      release: vi.fn(),
    } as unknown as W07WebhookPostgresClient))
    const { env, auditFetch } = envFixture()

    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant: vi.fn(async () => ({} as never)),
    })

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 })
    expect(calls.map((call) => call.sql)).toEqual(['BEGIN', expect.stringContaining('UPDATE membership_subscriptions SET plan_id'), expect.stringContaining("UPDATE membership_subscription_plan_change_attempts SET status = 'APPLIED'"), 'COMMIT'])
    expect(calls[1]?.sql).toContain('current_period_start = $11::timestamptz')
    expect(calls[2]?.sql).toContain('expires_at >= $15::timestamptz')
    expect(auditFetch).toHaveBeenCalledTimes(1)
    expect(auditFetch.mock.invocationCallOrder[0]).toBeGreaterThan(0)
  })

  it('rolls back the subscription CAS when the paired upgrade-attempt CAS loses', async () => {
    const change = {
      kind: 'PLAN_UPGRADE',
      attemptId,
      subscriberId,
      subscriptionId: 'sub_upgrade_01',
      expectedSubscriptionVersion: 4,
      expectedPlanId: previousPlanId,
      expectedPlanVersion: 1,
      targetPlanId,
      targetPlanVersion: 2,
      currentPeriodStart,
      currentPeriodEnd,
      expiresAt,
    }
    const offer = snapshot(change)
    const line = orderLine(offer, 300)
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(300)], rowCount: 1 }
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 }
      throw new Error('unexpected finance query')
    })
    const attempt = {
      attempt_id: attemptId,
      subscriber_id: subscriberId,
      subscription_id: 'sub_upgrade_01',
      expected_subscription_version: 4,
      expected_plan_id: previousPlanId,
      expected_plan_version: 1,
      target_plan_id: targetPlanId,
      target_plan_version: 2,
      current_period_start: currentPeriodStart,
      current_period_end: currentPeriodEnd,
      order_id: orderId,
      status: 'PENDING_PAYMENT',
      expires_at: expiresAt,
      updated_at: attemptUpdatedAt,
    }
    const subscription = {
      subscription_id: 'sub_upgrade_01',
      subscriber_id: subscriberId,
      plan_id: previousPlanId,
      plan_version: 1,
      creator_id: creatorId,
      status: 'ACTIVE',
      current_period_start: currentPeriodStart,
      current_period_end: currentPeriodEnd,
      cancel_at: null,
      entitlement_snapshot_ref: 'commerce-order:original:line:original',
      updated_at: '2026-11-18T10:00:00.000Z',
      version: 4,
    }
    const transactionSql: string[] = []
    const membership = nativePool(async (sql) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 }
      if (sql.includes('FROM membership_subscription_plan_change_attempts WHERE attempt_id = $1 LIMIT 1')) return { rows: [attempt], rowCount: 1 }
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 AND subscriber_id = $2 LIMIT 1')) return { rows: [subscription], rowCount: 1 }
      if (sql.includes("UPDATE membership_subscription_plan_change_attempts SET status = 'RECONCILIATION_REQUIRED'")) return { rows: [], rowCount: 1 }
      throw new Error('unexpected membership pool query')
    }, async () => ({
      query: vi.fn(async (sql: string) => {
        transactionSql.push(sql)
        if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [], rowCount: null }
        if (sql.includes('UPDATE membership_subscriptions SET plan_id')) return { rows: [{ subscription_id: subscription.subscription_id }], rowCount: 1 }
        if (sql.includes("UPDATE membership_subscription_plan_change_attempts SET status = 'APPLIED'")) return { rows: [], rowCount: 0 }
        throw new Error('unexpected transaction SQL')
      }),
      release: vi.fn(),
    } as unknown as W07WebhookPostgresClient))
    const { env, auditFetch } = envFixture()

    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant: vi.fn(async () => ({} as never)),
    })

    expect(result).toEqual({
      outcome: 'RECONCILIATION_REQUIRED',
      fulfilledCount: 0,
      reasonCode: 'UPGRADE_SUBSCRIPTION_CAS_LOST',
    })
    expect(transactionSql).toContain('ROLLBACK')
    expect(transactionSql).not.toContain('COMMIT')
    expect(auditFetch).not.toHaveBeenCalled()
  })
  it('fulfills a flexible founding membership using the selected immutable order amount', async () => {
    const offer = {
      ...snapshot(),
      priceMode: 'FLEXIBLE',
      priceMinor: null,
      minimumPriceMinor: 300,
      suggestedPriceMinor: 500,
      maximumPriceMinor: 900,
      selectedAmountMinor: 650,
      chargedAmountMinor: 650,
      offerKind: 'FOUNDING',
      foundingCapacity: 25,
    };
    const line = orderLine(offer, 650);
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(650)], rowCount: 1 };
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 };
      throw new Error('unexpected finance query');
    });

    let insertedRow: Record<string, unknown> | null = null;
    const foundingPlanRow = {
      ...planRow(),
      price_minor: null,
      price_mode: 'FLEXIBLE',
      minimum_price_minor: 300,
      suggested_price_minor: 500,
      maximum_price_minor: 900,
      offer_kind: 'FOUNDING',
      founding_capacity: 25,
    };
    const membership = nativePool(async (sql, values) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [foundingPlanRow], rowCount: 1 };
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        return { rows: insertedRow ? [insertedRow] : [], rowCount: insertedRow ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO membership_subscriptions')) {
        const [subscriptionId, sub, planId, version, creator, startedAt, periodStart, periodEnd, entitlementRef] = values;
        insertedRow = {
          subscription_id: subscriptionId,
          subscriber_id: sub,
          plan_id: planId,
          plan_version: version,
          creator_id: creator,
          status: 'ACTIVE',
          started_at: startedAt,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          entitlement_snapshot_ref: entitlementRef,
        };
        return { rows: [{ subscription_id: subscriptionId as string }], rowCount: 1 };
      }
      throw new Error('unexpected membership query');
    });

    const { env } = envFixture();
    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant: vi.fn(async () => ({} as never)),
    });

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 });
    expect(membership.query.mock.calls[0]?.[0]).toContain('v.price_mode');
    expect(membership.query.mock.calls[0]?.[0]).toContain('v.founding_capacity');
    expect(membership.query.mock.calls[0]?.[1]).toEqual([targetPlanId, 2]);
    expect(membership.query.mock.calls[2]?.[1]).toEqual(expect.arrayContaining([subscriberId, targetPlanId, creatorId]));
  });

})


describe('deterministic paid subscription grant reconciliation', () => {
  async function subscriptionIdForFixture() {
    const material = new TextEncoder().encode(
      'paid-membership-order-line-v1\u0000' + subscriberId + '\u0000' + orderId + '\u0000' + lineId,
    );
    const digest = await crypto.subtle.digest('SHA-256', material);
    const hex = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, '0')).join('');
    return 'sub_' + hex;
  }

  function subscriptionRow(subscriptionId: string, status = 'ACTIVE') {
    return {
      subscription_id: subscriptionId,
      subscriber_id: subscriberId,
      plan_id: targetPlanId,
      plan_version: 2,
      creator_id: creatorId,
      status,
      started_at: orderConfirmedAt,
      current_period_start: orderConfirmedAt,
      current_period_end: '2026-12-18T12:00:00.000Z',
      entitlement_snapshot_ref: 'commerce-order:' + orderId + ':line:' + lineId,
    };
  }

  it('rebuilds only a missing grant from the verified immutable paid order lineage', async () => {
    const offer = snapshot();
    const line = orderLine(offer, 500);
    const subscriptionId = await subscriptionIdForFixture();
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(500)], rowCount: 1 };
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 };
      if (sql.includes('FROM refunds WHERE payment_id')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM payment_provider_events')) return { rows: [], rowCount: 0 };
      throw new Error('unexpected finance query: ' + sql);
    });
    const membership = nativePool(async (sql) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 };
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        return { rows: [subscriptionRow(subscriptionId)], rowCount: 1 };
      }
      if (sql.includes('FROM membership_entitlement_grants')) return { rows: [], rowCount: 0 };
      throw new Error('unexpected membership query: ' + sql);
    });
    const createGrant = vi.fn(async () => ({} as never));
    const { env } = envFixture();

    const result = await reconcilePaidSubscriptionEntitlementGrant(env as never, {
      paymentId, merchantId, subscriptionId, now: '2026-11-20T12:00:00.000Z',
    }, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant,
    });

    expect(result).toMatchObject({ outcome: 'REBUILT', grantId: expect.stringMatching(/^grant_[a-f0-9]{64}$/) });
    expect(createGrant).toHaveBeenCalledWith(membership.pool, expect.objectContaining({
      sourceType: 'SUBSCRIPTION',
      sourceId: subscriptionId,
      status: 'ACTIVE',
      effectiveAt: orderConfirmedAt,
      expiresAt: '2026-12-18T12:00:00.000Z',
      grantReason: 'verified subscription payment',
    }), '2026-11-20T12:00:00.000Z');
  });

  it('does not rebuild a source with refund evidence', async () => {
    const offer = snapshot();
    const line = orderLine(offer, 500);
    const subscriptionId = await subscriptionIdForFixture();
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(500)], rowCount: 1 };
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 };
      if (sql.includes('FROM refunds WHERE payment_id')) return { rows: [{ refund_id: 'ref_existing' }], rowCount: 1 };
      throw new Error('unexpected finance query: ' + sql);
    });
    const membership = nativePool(async (sql) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 };
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        return { rows: [subscriptionRow(subscriptionId)], rowCount: 1 };
      }
      throw new Error('unexpected membership query: ' + sql);
    });
    const createGrant = vi.fn();
    const { env } = envFixture();

    const result = await reconcilePaidSubscriptionEntitlementGrant(env as never, {
      paymentId, merchantId, subscriptionId, now: '2026-11-20T12:00:00.000Z',
    }, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant: createGrant as never,
    });

    expect(result).toMatchObject({ outcome: 'RECONCILIATION_REQUIRED', reasonCode: 'PAYMENT_HAS_REFUND_EVIDENCE' });
    expect(createGrant).not.toHaveBeenCalled();
  });

  it('never reconstructs a terminal grant or overwrites its source decision', async () => {
    const offer = snapshot();
    const line = orderLine(offer, 500);
    const subscriptionId = await subscriptionIdForFixture();
    const finance = nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [paidOrder(500)], rowCount: 1 };
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 };
      if (sql.includes('FROM refunds WHERE payment_id')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM payment_provider_events')) return { rows: [], rowCount: 0 };
      throw new Error('unexpected finance query: ' + sql);
    });
    const terminalGrant = {
      grant_id: 'grant_terminal',
      subject_id: subscriberId,
      beneficiary_id: subscriberId,
      owner_type: 'CREATOR',
      owner_id: creatorId,
      source_type: 'SUBSCRIPTION',
      source_id: subscriptionId,
      plan_id: targetPlanId,
      source_version: 2,
      entitlement_key: 'creator.membership',
      resource_scope_type: 'CREATOR',
      resource_scope_id: creatorId,
      effective_at: orderConfirmedAt,
      expires_at: '2026-12-18T12:00:00.000Z',
      status: 'REFUNDED',
    };
    const membership = nativePool(async (sql) => {
      if (sql.includes('FROM membership_plans AS p')) return { rows: [planRow()], rowCount: 1 };
      if (sql.includes('FROM membership_subscriptions WHERE subscription_id = $1 LIMIT 1')) {
        return { rows: [subscriptionRow(subscriptionId)], rowCount: 1 };
      }
      if (sql.includes('FROM membership_entitlement_grants')) return { rows: [terminalGrant], rowCount: 1 };
      throw new Error('unexpected membership query: ' + sql);
    });
    const createGrant = vi.fn();
    const { env } = envFixture();

    const result = await reconcilePaidSubscriptionEntitlementGrant(env as never, {
      paymentId, merchantId, subscriptionId, now: '2026-11-20T12:00:00.000Z',
    }, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant: createGrant as never,
    });

    expect(result).toMatchObject({
      outcome: 'RECONCILIATION_REQUIRED',
      grantId: 'grant_terminal',
      reasonCode: 'EXISTING_GRANT_REQUIRES_SOURCE_REVIEW',
    });
    expect(createGrant).not.toHaveBeenCalled();
  });

});


describe('native PostgreSQL single-article purchase fulfillment', () => {
  const articleOfferId = 'aof_' + 'e'.repeat(64)
  const articleSnapshot = {
    offerId: articleOfferId, offerVersion: 2, contentId: 'article_content_01',
    contentVersion: '7', creatorId: 'creator_article_01', sellerRole: 'CREATOR',
    sellerId: 'creator_article_01', entitlementKey: 'content.purchase',
    sourceType: 'SINGLE_CONTENT_PURCHASE', priceMinor: 499, currency: 'USD',
    territoryCodes: ['SG'], rightsDecisionId: 'rights_decision_article_01',
    rightsDecisionVersion: 3, priceDecisionRef: 'price_decision_article_01',
    luckreadMarketAdmission: {
      marketCode: 'SG', productType: 'PAID_ARTICLE',
      buyerMarketDeclaration: {
        marketCode: 'SG', evidenceType: 'BUYER_DECLARATION',
        evidenceStatus: 'DECLARED_UNVERIFIED', resolvedAt: '2026-12-04T10:00:00.000Z',
      },
    },
  }

  function articleOrderLine(snapshot = articleSnapshot) {
    return {
      order_line_id: 'line_article_01', item_type: 'SINGLE_ARTICLE',
      item_ref: articleOfferId, item_version: '2', quantity: 1,
      unit_amount_minor: 499, line_total_minor: 499,
      item_snapshot_json: JSON.stringify(snapshot),
    }
  }

  function articleEnvironment(verified = true) {
    const env = {
      W07_DATABASE_DRIVER: 'neon',
      W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
      W06_GOVERNANCE: {
        fetch: vi.fn(async (request: Request) => {
          const body = await request.json() as Record<string, unknown>
          expect(body).toMatchObject({
            workRef: 'article_content_01', contentVersion: 7,
            licensorRef: 'creator_article_01', territoryCode: 'SG',
          })
          return Response.json({ data: {
            verified, decisionId: 'rights_decision_article_01', requestVersion: 3,
            workRef: 'article_content_01', contentVersion: 7,
            licensorRef: 'creator_article_01', useCase: 'SINGLE_ARTICLE_SALE',
            territoryCode: 'SG',
          } })
        }),
      } as unknown as Fetcher,
    }
    return env
  }

  function articleFinance(line = articleOrderLine()) {
    return nativePool(async (sql) => {
      if (sql.includes('FROM payments AS p')) return { rows: [{
        payment_id: paymentId, order_id: orderId, customer_id: subscriberId,
        provider: 'hyperswitch', merchant_id: merchantId, payment_status: 'succeeded',
        amount_minor: 499, payment_currency: 'USD', order_status: 'CONFIRMED',
        order_currency: 'USD', total_minor: 499, confirmed_at: orderConfirmedAt,
      }], rowCount: 1 }
      if (sql.includes('FROM order_lines WHERE order_id = $1')) return { rows: [line], rowCount: 1 }
      throw new Error('unexpected single-article finance query: ' + sql)
    })
  }

  it('grants exactly the purchased article after payment fulfillment and current W06 approval', async () => {
    const finance = articleFinance()
    const membership = nativePool(async () => ({ rows: [], rowCount: 0 }))
    const createGrant = vi.fn<typeof import('./entitlement-grant-postgres.js').createEntitlementGrant>(async () => ({} as never))
    const env = articleEnvironment(true)

    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant,
    })

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 })
    expect(env.W06_GOVERNANCE.fetch).toHaveBeenCalledOnce()
    expect(createGrant).toHaveBeenCalledOnce()
    const [grantPool, grantInput, effectiveAt] = createGrant.mock.calls[0]!
    expect(grantPool).toBe(membership.pool)
    expect(effectiveAt).toBe(orderConfirmedAt)
    expect(grantInput).toMatchObject({
      subjectId: subscriberId, beneficiaryId: subscriberId,
      ownerType: 'CREATOR', ownerId: 'creator_article_01',
      sourceType: 'SINGLE_CONTENT_PURCHASE',
      sourceId: 'commerce-order:' + orderId + ':line:line_article_01',
      planId: null, offerId: articleOfferId, sourceVersion: 2,
      entitlementKey: 'content.purchase', resourceScopeType: 'CONTENT',
      resourceScopeId: 'article_content_01', effectiveAt: orderConfirmedAt,
      expiresAt: null, status: 'ACTIVE',
      idempotencyKey: 'single-article-payment:' + orderId + ':line:line_article_01',
      correlationId: 'payment:' + paymentId,
    })
    expect(grantInput.grantId).toMatch(/^grant_[a-f0-9]{64}$/)
    expect(grantInput.resourceScopeId).not.toBe('creator_article_01')
    expect(membership.query).not.toHaveBeenCalled()
  })

  it('does not grant an article when W06 no longer confirms the exact rights decision', async () => {
    const finance = articleFinance()
    const membership = nativePool(async () => ({ rows: [], rowCount: 0 }))
    const createGrant = vi.fn<typeof import('./entitlement-grant-postgres.js').createEntitlementGrant>(async () => ({} as never))

    const result = await fulfillPaidMembershipOrder(articleEnvironment(false), paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant,
    })

    expect(result).toEqual({
      outcome: 'RECONCILIATION_REQUIRED', fulfilledCount: 0,
      reasonCode: 'SINGLE_ARTICLE_RIGHTS_DECISION_NO_LONGER_CURRENT',
    })
    expect(createGrant).not.toHaveBeenCalled()
  })

  it('fails closed on an altered article price before W06 or grant issuance', async () => {
    const tampered = articleOrderLine({ ...articleSnapshot, priceMinor: 1 })
    const finance = articleFinance(tampered)
    const membership = nativePool(async () => ({ rows: [], rowCount: 0 }))
    const createGrant = vi.fn<typeof import('./entitlement-grant-postgres.js').createEntitlementGrant>(async () => ({} as never))
    const env = articleEnvironment(true)

    await expect(fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance.pool,
      getMembershipPostgresPool: () => membership.pool,
      createGrant,
    })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })

    expect(env.W06_GOVERNANCE.fetch).not.toHaveBeenCalled()
    expect(createGrant).not.toHaveBeenCalled()
  })
})
