import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { GroupSeatPoolPurchaseInput, GroupSeatPoolPurchaseResult } from './group-seat-pool-postgres.js'
import { fulfillPaidMembershipOrder } from './paid-membership-order-fulfillment.js'

const paymentId = 'pay_' + 'b'.repeat(26)
const merchantId = 'merchant_1'
const orderId = 'ord_group_01'
const orderLineId = 'orl_group_01'
const purchaserId = 'user_group_buyer'
const creatorId = 'creator_1'
const planId = 'plan_' + 'a'.repeat(64)
const groupWorkspaceId = 'org_group_01'
const confirmedAt = '2026-12-01T00:00:00.000Z'
const fulfilledAt = '2026-12-08T04:00:00.000Z'

function fakePool(
  handler: (sql: string, values: unknown[]) => Promise<Array<Record<string, unknown>>>,
): W07WebhookPostgresPool {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) {
      const rows = await handler(sql, values)
      return { rows: rows as Row[], rowCount: rows.length }
    },
    async connect() {
      throw new Error('unexpected transaction on read-only fulfillment fixture')
    },
  }
}

function paidOrder(totalMinor: number) {
  return {
    payment_id: paymentId,
    order_id: orderId,
    customer_id: purchaserId,
    provider: 'hyperswitch',
    merchant_id: merchantId,
    payment_status: 'succeeded',
    amount_minor: totalMinor,
    payment_currency: 'USD',
    order_status: 'CONFIRMED',
    order_currency: 'USD',
    total_minor: totalMinor,
    confirmed_at: confirmedAt,
  }
}

function paidGroupLine(overrides: Record<string, unknown> = {}) {
  const snapshot = {
    planId,
    planVersion: 2,
    creatorId,
    name: 'Team membership',
    tier: 'team',
    billingInterval: 'MONTHLY',
    trialPeriodDays: 0,
    priceMode: 'FIXED',
    priceMinor: 500,
    minimumPriceMinor: null,
    suggestedPriceMinor: null,
    maximumPriceMinor: null,
    selectedAmountMinor: 500,
    offerKind: 'STANDARD',
    foundingCapacity: null,
    chargedAmountMinor: 500,
    currency: 'USD',
    benefits: ['Creator archive'],
    groupSeatPurchase: { version: 1, groupWorkspaceId, seatCount: 3 },
  }
  return {
    order_line_id: orderLineId,
    item_type: 'MEMBERSHIP_PLAN',
    item_ref: planId,
    item_version: '2',
    quantity: 3,
    unit_amount_minor: 500,
    line_subtotal_minor: 1500,
    line_discount_minor: 0,
    line_tax_minor: 120,
    line_total_minor: 1620,
    item_snapshot_json: JSON.stringify(snapshot),
    ...overrides,
  }
}

const planRow = {
  plan_id: planId,
  owner_type: 'CREATOR',
  owner_id: creatorId,
  plan_version: 2,
  name: 'Team membership',
  tier: 'team',
  billing_interval: 'MONTHLY',
  trial_period_days: 0,
  price_minor: 500,
  price_mode: 'FIXED',
  minimum_price_minor: null,
  suggested_price_minor: null,
  maximum_price_minor: null,
  offer_kind: 'STANDARD',
  founding_capacity: null,
  currency: 'USD',
  benefits_json: JSON.stringify(['Creator archive']),
}

function pools(line: Record<string, unknown>, totalMinor: number) {
  const finance = fakePool(async (sql) => {
    if (sql.includes('FROM payments AS p')) return [paidOrder(totalMinor)]
    if (sql.includes('FROM order_lines WHERE order_id = $1')) return [line]
    throw new Error('unexpected finance query: ' + sql)
  })
  const membership = fakePool(async (sql) => {
    if (sql.includes('FROM membership_plans AS p')) return [planRow]
    throw new Error('unexpected membership query: ' + sql)
  })
  return { finance, membership }
}

const env = {
  W07_DATABASE_DRIVER: 'neon',
  W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
}

describe('verified paid Group Workspace seat-pool fulfillment', () => {
  it('creates one paid seat pool from the verified order line and preserves tax in finance totals', async () => {
    const { finance, membership } = pools(paidGroupLine(), 1620)
    let received: GroupSeatPoolPurchaseInput | undefined
    const createGroupSeatPool = vi.fn(async (
      _pool: W07WebhookPostgresPool,
      input: GroupSeatPoolPurchaseInput,
    ): Promise<GroupSeatPoolPurchaseResult> => {
      received = input
      return { created: true, poolId: input.poolId, seatCount: input.seatCount }
    })

    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance,
      getMembershipPostgresPool: () => membership,
      createGroupSeatPool,
      now: () => new Date(fulfilledAt),
    })

    expect(result).toEqual({ outcome: 'APPLIED', fulfilledCount: 1 })
    expect(createGroupSeatPool).toHaveBeenCalledTimes(1)
    expect(received).toMatchObject({
      orderId,
      orderLineId,
      groupWorkspaceId,
      purchaserUserId: purchaserId,
      creatorId,
      planId,
      planVersion: 2,
      billingInterval: 'MONTHLY',
      seatCount: 3,
      currency: 'USD',
      unitAmountMinor: 500,
      paymentId,
      effectiveAt: confirmedAt,
      expiresAt: '2027-01-01T00:00:00.000Z',
      now: fulfilledAt,
    })
    expect(received?.poolId).toMatch(/^gsp_[a-f0-9]{64}$/)
    expect(createGroupSeatPool.mock.calls[0]?.[0]).toBe(membership)
  })

  it('treats an exact repeated signed payment fulfillment as already applied', async () => {
    const { finance, membership } = pools(paidGroupLine(), 1620)
    const createGroupSeatPool = vi.fn(async (
      _pool: W07WebhookPostgresPool,
      input: GroupSeatPoolPurchaseInput,
    ): Promise<GroupSeatPoolPurchaseResult> => ({
      created: false,
      poolId: input.poolId,
      seatCount: input.seatCount,
    }))

    const result = await fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance,
      getMembershipPostgresPool: () => membership,
      createGroupSeatPool,
      now: () => new Date(fulfilledAt),
    })

    expect(result).toEqual({ outcome: 'ALREADY_APPLIED', fulfilledCount: 1 })
    expect(createGroupSeatPool).toHaveBeenCalledTimes(1)
  })

  it('fails closed when a group seat order contains a coupon discount', async () => {
    const { finance, membership } = pools(paidGroupLine({ line_discount_minor: 10, line_total_minor: 1610 }), 1610)
    const createGroupSeatPool = vi.fn()

    await expect(fulfillPaidMembershipOrder(env, paymentId, merchantId, {
      getFinancePostgresPool: () => finance,
      getMembershipPostgresPool: () => membership,
      createGroupSeatPool: createGroupSeatPool as never,
    })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 })

    expect(createGroupSeatPool).not.toHaveBeenCalled()
  })
})
