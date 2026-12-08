import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { transitionEntitlementGrant } from './entitlement-grant-postgres.js'
import { reconcileSucceededRefundSourceGrants, reconcileLostDisputeSourceGrants } from './refund-source-grant-reconciliation.js'
import { reconcilePaidGroupSeatPoolFinancialTerminal } from './group-seat-pool-financial-reconciliation-postgres.js'

vi.mock('./entitlement-grant-postgres.js', () => ({
  transitionEntitlementGrant: vi.fn(),
}))

vi.mock('./group-seat-pool-financial-reconciliation-postgres.js', () => ({
  reconcilePaidGroupSeatPoolFinancialTerminal: vi.fn(),
}))

const refund = {
  refund_id: 'ref_' + 'a'.repeat(26),
  order_id: 'order_refund_1',
  customer_id: 'user_1',
  payment_id: 'pay_' + 'b'.repeat(26),
  merchant_id: 'merchant_1',
  amount_minor: '300',
  currency: 'USD',
  status: 'SUCCEEDED',
}
const line = {
  order_line_id: 'line_1',
  item_type: 'MEMBERSHIP_PLAN',
  quantity: '1',
  line_total_minor: '300',
}
const subscription = {
  subscription_id: 'sub_1',
  subscriber_id: 'user_1',
  creator_id: 'creator_1',
}
const grant = (id: string, status = 'ACTIVE') => ({
  grant_id: id, status, version: '2', source_type: 'SUBSCRIPTION',
  source_id: 'sub_1', beneficiary_id: 'user_1', owner_type: 'CREATOR', owner_id: 'creator_1',
})

function pool(rows: { refund?: unknown[]; payment?: unknown[]; lines?: unknown[]; subscriptions?: unknown[]; grants?: unknown[] } = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const finance = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      if (sql.includes('FROM payments')) return { rows: rows.payment ?? [{ order_id: refund.order_id, customer_id: refund.customer_id, merchant_id: 'merchant_1', payment_status: 'succeeded', payment_amount: '300', payment_currency: 'USD', order_total: '300', order_currency: 'USD' }], rowCount: 1 }
      if (sql.includes('FROM refunds')) return { rows: rows.refund ?? [refund], rowCount: 1 }
      if (sql.includes('FROM order_lines')) return { rows: rows.lines ?? [line], rowCount: 1 }
      throw new Error('Unexpected finance query: ' + sql)
    },
  } as unknown as W07WebhookPostgresPool
  const membership = {
    async query(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      if (sql.includes('FROM membership_subscriptions')) return { rows: rows.subscriptions ?? [subscription], rowCount: 1 }
      if (sql.includes('FROM membership_entitlement_grants')) return { rows: rows.grants ?? [grant('grant_1'), grant('grant_2')], rowCount: 2 }
      throw new Error('Unexpected membership query: ' + sql)
    },
  } as unknown as W07WebhookPostgresPool
  return { finance, membership, calls }
}

describe('W07 refund source grant reconciliation', () => {
  beforeEach(() => {
    vi.mocked(transitionEntitlementGrant).mockReset()
    vi.mocked(reconcilePaidGroupSeatPoolFinancialTerminal).mockReset()
    vi.mocked(reconcilePaidGroupSeatPoolFinancialTerminal).mockResolvedValue({
      outcome: 'APPLIED', grantCount: 2, seatCount: 3,
    })
  })

  it('refunds only grants belonging to the exact membership subscription source', async () => {
    const fake = pool()
    const result = await reconcileSucceededRefundSourceGrants(
      fake.finance, fake.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 2 })
    expect(transitionEntitlementGrant).toHaveBeenCalledTimes(2)
    expect(vi.mocked(transitionEntitlementGrant).mock.calls.map(call => call[1])).toEqual([
      expect.objectContaining({
        grantId: 'grant_1', expectedVersion: 2, status: 'REFUNDED',
        idempotencyKey: 'refund-source-grant:' + refund.refund_id + ':grant_1',
      }),
      expect.objectContaining({
        grantId: 'grant_2', expectedVersion: 2, status: 'REFUNDED',
        idempotencyKey: 'refund-source-grant:' + refund.refund_id + ':grant_2',
      }),
    ])
    expect(fake.calls.find(call => call.sql.includes('FROM membership_entitlement_grants'))?.values)
      .toEqual(['SUBSCRIPTION', 'sub_1', 'user_1'])
  })

  it('does not revoke grants for partial refunds or ambiguous order-line mappings', async () => {
    const partial = pool({ refund: [{ ...refund, amount_minor: '150' }] })
    const partialResult = await reconcileSucceededRefundSourceGrants(
      partial.finance, partial.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(partialResult.reasonCode).toBe('REFUND_NOT_EXACT_MEMBERSHIP_LINE')
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()

    const ambiguous = pool({ lines: [line, { ...line, order_line_id: 'line_2' }] })
    const ambiguousResult = await reconcileSucceededRefundSourceGrants(
      ambiguous.finance, ambiguous.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(ambiguousResult.reasonCode).toBe('REFUND_ORDER_LINE_NOT_UNIQUE')
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('leaves gift entitlement refunds to the dedicated gift reconciler', async () => {
    const giftLine = {
      ...line,
      item_snapshot_json: JSON.stringify({ planId: 'plan_1', membershipGift: { version: 1 } }),
    }
    const fake = pool({ lines: [giftLine], subscriptions: [] })
    const result = await reconcileSucceededRefundSourceGrants(
      fake.finance, fake.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({
      outcome: 'ALREADY_APPLIED', grantCount: 0, reasonCode: 'GIFT_ORDER_OWNED_BY_GIFT_RECONCILER',
    })
    expect(fake.calls.some(call => call.sql.includes('FROM membership_subscriptions'))).toBe(false)
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('fails closed when the subscription source is missing or non-unique', async () => {
    const missing = pool({ subscriptions: [] })
    const missingResult = await reconcileSucceededRefundSourceGrants(
      missing.finance, missing.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(missingResult.reasonCode).toBe('REFUND_SUBSCRIPTION_SOURCE_NOT_UNIQUE')
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('keeps terminal grants unchanged and is replay-safe after a prior refund', async () => {
    const terminal = pool({ grants: [grant('grant_expired', 'EXPIRED'), grant('grant_refunded', 'REFUNDED')] })
    const result = await reconcileSucceededRefundSourceGrants(
      terminal.finance, terminal.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({ outcome: 'ALREADY_APPLIED', grantCount: 2 })
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('revokes only the exact subscription source after a full-order dispute is lost', async () => {
    const fake = pool()
    const paymentId = 'pay_' + 'c'.repeat(26)
    const result = await reconcileLostDisputeSourceGrants(
      fake.finance, fake.membership, paymentId, 'merchant_1', 300, 'USD', '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 2 })
    expect(transitionEntitlementGrant).toHaveBeenCalledTimes(2)
    expect(vi.mocked(transitionEntitlementGrant).mock.calls.map(call => call[1])).toEqual([
      expect.objectContaining({
        grantId: 'grant_1', status: 'REVOKED',
        idempotencyKey: 'dispute-lost-source-grant:' + paymentId + ':grant_1',
      }),
      expect.objectContaining({
        grantId: 'grant_2', status: 'REVOKED',
        idempotencyKey: 'dispute-lost-source-grant:' + paymentId + ':grant_2',
      }),
    ])
  })

  it('refunds the exact content-scoped single-article grant after a full refund', async () => {
    const offerId = 'aof_' + 'd'.repeat(64);
    const sourceId = 'commerce-order:' + refund.order_id + ':line:line_1';
    const snapshot = {
      offerId, offerVersion: 2, contentId: 'content_article_1', contentVersion: '7',
      creatorId: 'creator_1', sellerRole: 'CREATOR', sellerId: 'creator_1',
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      rightsDecisionId: 'rights_1', rightsDecisionVersion: 3,
    };
    const contentLine = {
      order_line_id: 'line_1', item_type: 'SINGLE_ARTICLE', item_ref: offerId,
      item_version: '2', item_snapshot_json: JSON.stringify(snapshot),
      quantity: '1', line_total_minor: '300',
    };
    const contentGrant = {
      grant_id: 'grant_content_1', status: 'ACTIVE', version: '2',
      source_type: 'SINGLE_CONTENT_PURCHASE', source_id: sourceId,
      beneficiary_id: 'user_1', owner_type: 'CREATOR', owner_id: 'creator_1',
      entitlement_key: 'content.purchase', resource_scope_type: 'CONTENT',
      resource_scope_id: 'content_article_1',
    };
    const fake = pool({ lines: [contentLine], grants: [contentGrant] });
    const result = await reconcileSucceededRefundSourceGrants(
      fake.finance, fake.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    );
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 1 });
    expect(transitionEntitlementGrant).toHaveBeenCalledWith(fake.membership, expect.objectContaining({
      grantId: 'grant_content_1', expectedVersion: 2, status: 'REFUNDED',
      idempotencyKey: 'refund-source-grant:' + refund.refund_id + ':grant_content_1',
    }));
  });

  it('revokes the exact content-scoped single-article grant after a lost full-order dispute', async () => {
    const offerId = 'aof_' + 'd'.repeat(64);
    const sourceId = 'commerce-order:' + refund.order_id + ':line:line_1';
    const snapshot = {
      offerId, offerVersion: 2, contentId: 'content_article_1', contentVersion: '7',
      creatorId: 'creator_1', sellerRole: 'CREATOR', sellerId: 'creator_1',
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      rightsDecisionId: 'rights_1', rightsDecisionVersion: 3,
    };
    const contentLine = {
      order_line_id: 'line_1', item_type: 'SINGLE_ARTICLE', item_ref: offerId,
      item_version: '2', item_snapshot_json: JSON.stringify(snapshot),
      quantity: '1', line_total_minor: '300',
    };
    const contentGrant = {
      grant_id: 'grant_content_1', status: 'ACTIVE', version: '2',
      source_type: 'SINGLE_CONTENT_PURCHASE', source_id: sourceId,
      beneficiary_id: 'user_1', owner_type: 'CREATOR', owner_id: 'creator_1',
      entitlement_key: 'content.purchase', resource_scope_type: 'CONTENT',
      resource_scope_id: 'content_article_1',
    };
    const fake = pool({ lines: [contentLine], grants: [contentGrant] });
    const result = await reconcileLostDisputeSourceGrants(
      fake.finance, fake.membership, 'pay_' + 'c'.repeat(26), 'merchant_1',
      300, 'USD', '2026-12-03T12:00:00.000Z',
    );
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 1 });
    const disputeLineQuery = fake.calls.find(call => call.sql.includes('FROM order_lines'));
    expect(disputeLineQuery?.sql).toContain('item_ref');
    expect(disputeLineQuery?.sql).toContain('item_version');
    expect(disputeLineQuery?.sql).toContain('item_snapshot_json');
    expect(transitionEntitlementGrant).toHaveBeenCalledWith(fake.membership, expect.objectContaining({
      grantId: 'grant_content_1', expectedVersion: 2, status: 'REVOKED',
      idempotencyKey: 'dispute-lost-source-grant:' + 'pay_' + 'c'.repeat(26) + ':grant_content_1',
    }));
  });

  it('routes only an exact full refund of a Group Workspace seat order to the pool closeout', async () => {
    const planId = 'plan_' + 'e'.repeat(64)
    const groupLine = {
      order_line_id: 'line_1', item_type: 'MEMBERSHIP_PLAN', item_ref: planId, item_version: '1',
      quantity: '3', unit_amount_minor: '100', line_subtotal_minor: '300',
      line_discount_minor: '0', line_tax_minor: '0', line_total_minor: '300',
      item_snapshot_json: JSON.stringify({
        planId, planVersion: 1, creatorId: 'creator_1', billingInterval: 'MONTHLY',
        currency: 'USD', priceMode: 'FIXED', priceMinor: 100, chargedAmountMinor: 100,
        groupSeatPurchase: { version: 1, groupWorkspaceId: 'org_1', seatCount: 3 },
      }),
    }
    const fake = pool({ lines: [groupLine] })
    const result = await reconcileSucceededRefundSourceGrants(
      fake.finance, fake.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 2 })
    expect(reconcilePaidGroupSeatPoolFinancialTerminal).toHaveBeenCalledWith(fake.membership,
      expect.objectContaining({
        orderId: refund.order_id, orderLineId: 'line_1', paymentId: refund.payment_id,
        groupWorkspaceId: 'org_1', purchaserUserId: 'user_1', creatorId: 'creator_1',
        planId, planVersion: 1, seatCount: 3, unitAmountMinor: 100,
        lineSubtotalMinor: 300, terminal: 'REFUND', financialEventId: refund.refund_id,
      }))
    expect(fake.calls.some(call => call.sql.includes('FROM membership_subscriptions'))).toBe(false)
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('does not close a Group Workspace pool for a partial refund', async () => {
    const planId = 'plan_' + 'f'.repeat(64)
    const groupLine = {
      order_line_id: 'line_1', item_type: 'MEMBERSHIP_PLAN', item_ref: planId, item_version: '1',
      quantity: '3', unit_amount_minor: '100', line_subtotal_minor: '300',
      line_discount_minor: '0', line_tax_minor: '0', line_total_minor: '300',
      item_snapshot_json: JSON.stringify({
        planId, planVersion: 1, creatorId: 'creator_1', billingInterval: 'MONTHLY',
        currency: 'USD', priceMode: 'FIXED', priceMinor: 100, chargedAmountMinor: 100,
        groupSeatPurchase: { version: 1, groupWorkspaceId: 'org_1', seatCount: 3 },
      }),
    }
    const fake = pool({ refund: [{ ...refund, amount_minor: '150' }], lines: [groupLine] })
    const result = await reconcileSucceededRefundSourceGrants(
      fake.finance, fake.membership, refund.refund_id, '2026-12-03T12:00:00.000Z',
    )
    expect(result.reasonCode).toBe('REFUND_NOT_EXACT_GROUP_SEAT_LINE')
    expect(reconcilePaidGroupSeatPoolFinancialTerminal).not.toHaveBeenCalled()
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('routes a full lost Group Workspace seat-purchase dispute to suspended pool closeout', async () => {
    const planId = 'plan_' + 'a'.repeat(64)
    const groupLine = {
      order_line_id: 'line_1', item_type: 'MEMBERSHIP_PLAN', item_ref: planId, item_version: '1',
      quantity: '3', unit_amount_minor: '100', line_subtotal_minor: '300',
      line_discount_minor: '0', line_tax_minor: '0', line_total_minor: '300',
      item_snapshot_json: JSON.stringify({
        planId, planVersion: 1, creatorId: 'creator_1', billingInterval: 'MONTHLY',
        currency: 'USD', priceMode: 'FIXED', priceMinor: 100, chargedAmountMinor: 100,
        groupSeatPurchase: { version: 1, groupWorkspaceId: 'org_1', seatCount: 3 },
      }),
    }
    const fake = pool({ lines: [groupLine] })
    const paymentId = 'pay_' + 'c'.repeat(26)
    const result = await reconcileLostDisputeSourceGrants(
      fake.finance, fake.membership, paymentId, 'merchant_1', 300, 'USD', '2026-12-03T12:00:00.000Z',
    )
    expect(result).toEqual({ outcome: 'APPLIED', grantCount: 2 })
    expect(reconcilePaidGroupSeatPoolFinancialTerminal).toHaveBeenCalledWith(fake.membership,
      expect.objectContaining({
        orderId: refund.order_id, orderLineId: 'line_1', paymentId,
        groupWorkspaceId: 'org_1', purchaserUserId: 'user_1', creatorId: 'creator_1',
        planId, planVersion: 1, seatCount: 3, terminal: 'LOST_DISPUTE',
        financialEventId: paymentId,
      }))
    expect(fake.calls.some(call => call.sql.includes('FROM membership_subscriptions'))).toBe(false)
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })

  it('does not revoke a membership grant for partial or mismatched chargebacks', async () => {
    const partial = pool({ payment: [{
      order_id: refund.order_id, customer_id: refund.customer_id, merchant_id: 'merchant_1',
      payment_status: 'succeeded', payment_amount: '150', payment_currency: 'USD',
      order_total: '300', order_currency: 'USD',
    }] })
    const result = await reconcileLostDisputeSourceGrants(
      partial.finance, partial.membership, 'pay_' + 'c'.repeat(26), 'merchant_1', 150, 'USD', '2026-12-03T12:00:00.000Z',
    )
    expect(result.reasonCode).toBe('DISPUTE_PAYMENT_NOT_FULL_ORDER')
    expect(transitionEntitlementGrant).not.toHaveBeenCalled()
  })
})
