import { describe, expect, it } from 'vitest';
import {
  createCommerceOrder,
  OrderPersistenceError,
  type AuthoritativelyPricedOrder,
  type OrderCreateIdempotencyRow,
  type OrderCreatePersistenceStore,
  type OrderCreateTransactionInput,
  type OrderPersistenceDependencies,
} from './order-persistence.js';

const NOW = new Date('2026-11-19T12:00:00.000Z');
const request = { items: [{ itemRef: 'plan_abc', quantity: 1 }] };

const pricingFor = async (
  input: { items: readonly { itemRef: string; quantity: number }[] },
): Promise<AuthoritativelyPricedOrder> => ({
  currency: 'USD',
  items: input.items.map((item) => ({
    itemType: 'MEMBERSHIP_PLAN',
    itemRef: item.itemRef,
    itemVersion: '1',
    quantity: item.quantity,
    unitAmountMinor: 1200,
    currency: 'USD',
    lineDiscountMinor: 0,
    lineTaxMinor: 0,
    itemSnapshotJson: JSON.stringify({ planId: item.itemRef, planVersion: 1 }),
  })),
});

function deterministicDependencies(prefix: string): OrderPersistenceDependencies {
  let id = 0;
  return {
    now: () => new Date(NOW),
    createId: (kind) => prefix + '_' + kind + '_' + (++id),
  };
}

function memoryStore(options: { loseClaim?: boolean } = {}) {
  let row: OrderCreateIdempotencyRow | null = null;
  let persistCalls = 0;
  let lastInput: OrderCreateTransactionInput | null = null;

  const store: OrderCreatePersistenceStore = {
    async readIdempotencyRow(customerId, idempotencyKey) {
      if (!row || row.customer_id !== customerId || row.idempotency_key !== idempotencyKey) return null;
      return { ...row };
    },
    async persistNewOrder(input) {
      persistCalls += 1;
      lastInput = input;
      row = {
        id: input.idempotencyId,
        customer_id: input.customerId,
        operation_key: input.operationKey,
        idempotency_key: input.idempotencyKey,
        request_hash: input.requestHash,
        state: 'COMPLETED',
        response_status: 201,
        response_json: input.responseJson,
        created_at: input.createdAt,
        expires_at: input.expiresAt,
      };
      return {
        statementCount: input.lines.length + 4,
        expireChanges: 0,
        claimChanges: options.loseClaim ? 0 : 1,
        completionChanges: options.loseClaim ? 0 : 1,
        orderChanges: options.loseClaim ? 0 : 1,
        lineChanges: options.loseClaim ? [] : input.lines.map(() => 1),
      };
    },
  };

  return {
    store,
    get persistCalls() { return persistCalls; },
    get lastInput() { return lastInput; },
    get row() { return row ? { ...row } : null; },
  };
}

describe('PAY-002 order creation with the Neon persistence contract', () => {
  it('persists authoritative order values and a completed replay record through the injected store', async () => {
    const fixture = memoryStore();
    const result = await createCommerceOrder(
      fixture.store, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('first'),
    );

    expect(result).toMatchObject({
      status: 201,
      replayed: false,
      data: { status: 'CREATED', currency: 'USD', totalMinor: 1200 },
    });
    expect(fixture.persistCalls).toBe(1);
    expect(fixture.lastInput?.order.totalMinor).toBe(1200);
    expect(fixture.lastInput?.lines).toHaveLength(1);
    expect(fixture.row).toMatchObject({
      state: 'COMPLETED',
      response_status: 201,
      response_json: JSON.stringify(result.data),
    });
    expect(fixture.row?.response_json).not.toContain('customerId');
    expect(fixture.row?.response_json).not.toContain('requestId');
  });

  it('persists SINGLE_ARTICLE as its distinct immutable order-line type', async () => {
    const fixture = memoryStore();
    const offerId = 'aof_' + 'a'.repeat(64);
    const result = await createCommerceOrder(
      fixture.store,
      'customer_1',
      'article_key_1',
      { items: [{ itemRef: offerId, quantity: 1 }] },
      async () => ({ currency: 'USD', items: [{
        itemType: 'SINGLE_ARTICLE', itemRef: offerId, itemVersion: '2', quantity: 1,
        unitAmountMinor: 1200, currency: 'USD', lineDiscountMinor: 0, lineTaxMinor: 0,
        itemSnapshotJson: JSON.stringify({ offerId, offerVersion: 2, contentId: 'content_1' }),
      }] }),
      deterministicDependencies('article'),
    );
    expect(result.data.totalMinor).toBe(1200);
    expect(fixture.lastInput?.lines[0]?.item.itemType).toBe('SINGLE_ARTICLE');
  });

  it('replays the persisted response without resolving prices or writing again', async () => {
    const fixture = memoryStore();
    const first = await createCommerceOrder(
      fixture.store, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('first'),
    );
    const replay = await createCommerceOrder(
      fixture.store,
      'customer_1',
      'key_1',
      request,
      async () => { throw new Error('pricing must not run for an idempotent replay'); },
      deterministicDependencies('replay'),
    );

    expect(replay).toEqual({ ...first, replayed: true });
    expect(fixture.persistCalls).toBe(1);
  });

  it('rejects reuse of one idempotency key for a different canonical basket', async () => {
    const fixture = memoryStore();
    await createCommerceOrder(
      fixture.store, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('first'),
    );

    await expect(createCommerceOrder(
      fixture.store,
      'customer_1',
      'key_1',
      { items: [{ itemRef: 'plan_other', quantity: 1 }] },
      pricingFor,
      deterministicDependencies('second'),
    )).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT',
      status: 409,
    });
    expect(fixture.persistCalls).toBe(1);
  });

  it('persists a workspace-scoped group seat purchase with the exact seat quantity', async () => {
    const fixture = memoryStore()
    const groupWorkspaceId = 'org_group_01'
    const groupRequest = { items: [{ itemRef: 'plan_group', quantity: 3, groupWorkspaceId }] }
    const result = await createCommerceOrder(
      fixture.store,
      'customer_group_buyer',
      'group_key_1',
      groupRequest,
      async (input) => ({
        currency: 'USD',
        items: input.items.map((item) => ({
          itemType: 'MEMBERSHIP_PLAN',
          itemRef: item.itemRef,
          itemVersion: '2',
          quantity: item.quantity,
          unitAmountMinor: 500,
          currency: 'USD',
          lineDiscountMinor: 0,
          lineTaxMinor: 60,
          itemSnapshotJson: JSON.stringify({
            planId: item.itemRef,
            planVersion: 2,
            groupSeatPurchase: {
              version: 1,
              groupWorkspaceId,
              seatCount: item.quantity,
            },
          }),
        })),
      }),
      deterministicDependencies('group'),
    )
    expect(result.data.totalMinor).toBe(1560)
    expect(fixture.lastInput?.lines[0]?.item.quantity).toBe(3)
    expect(JSON.parse(fixture.lastInput!.lines[0]!.item.itemSnapshotJson)).toMatchObject({
      groupSeatPurchase: { version: 1, groupWorkspaceId, seatCount: 3 },
    })
  })

  it('rejects a priced group snapshot bound to a different workspace or seat count', async () => {
    const fixture = memoryStore()
    const requestForGroup = { items: [{ itemRef: 'plan_group', quantity: 3, groupWorkspaceId: 'org_group_01' }] }
    for (const groupSeatPurchase of [
      { version: 1, groupWorkspaceId: 'org_other_workspace', seatCount: 3 },
      { version: 1, groupWorkspaceId: 'org_group_01', seatCount: 2 },
    ]) {
      await expect(createCommerceOrder(
        fixture.store,
        'customer_group_buyer',
        'group_key_invalid_' + groupSeatPurchase.seatCount + groupSeatPurchase.groupWorkspaceId,
        requestForGroup,
        async (input) => ({
          currency: 'USD',
          items: input.items.map((item) => ({
            itemType: 'MEMBERSHIP_PLAN',
            itemRef: item.itemRef,
            itemVersion: '2',
            quantity: item.quantity,
            unitAmountMinor: 500,
            currency: 'USD',
            lineDiscountMinor: 0,
            lineTaxMinor: 0,
            itemSnapshotJson: JSON.stringify({ planId: item.itemRef, planVersion: 2, groupSeatPurchase }),
          })),
        }),
        deterministicDependencies('group_invalid'),
      )).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    }
    expect(fixture.persistCalls).toBe(0)
  })

  it('binds the group workspace and seat count into order idempotency', async () => {
    const fixture = memoryStore()
    const firstRequest = { items: [{ itemRef: 'plan_group', quantity: 3, groupWorkspaceId: 'org_group_01' }] }
    const secondRequest = { items: [{ itemRef: 'plan_group', quantity: 3, groupWorkspaceId: 'org_group_02' }] }
    const priceForGroup = async (input: { items: readonly { itemRef: string; quantity: number; groupWorkspaceId?: string }[] }) => ({
      currency: 'USD',
      items: input.items.map((item) => ({
        itemType: 'MEMBERSHIP_PLAN' as const,
        itemRef: item.itemRef,
        itemVersion: '2',
        quantity: item.quantity,
        unitAmountMinor: 500,
        currency: 'USD',
        lineDiscountMinor: 0,
        lineTaxMinor: 0,
        itemSnapshotJson: JSON.stringify({
          planId: item.itemRef,
          planVersion: 2,
          groupSeatPurchase: { version: 1, groupWorkspaceId: item.groupWorkspaceId, seatCount: item.quantity },
        }),
      })),
    })
    await createCommerceOrder(fixture.store,'customer_group_buyer','group_idem_key',firstRequest,priceForGroup,deterministicDependencies('group_one'))
    await expect(createCommerceOrder(
      fixture.store,'customer_group_buyer','group_idem_key',secondRequest,priceForGroup,deterministicDependencies('group_two'),
    )).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT', status: 409 })
    expect(fixture.persistCalls).toBe(1)
  })

  it('binds the coupon code into the order idempotency fingerprint', async () => {
    const fixture = memoryStore()
    const couponCode = 'LR' + 'A'.repeat(48)
    await createCommerceOrder(
      fixture.store,
      'customer_1',
      'key_coupon',
      { ...request, couponCode },
      pricingFor,
      deterministicDependencies('coupon'),
    )
    await expect(createCommerceOrder(
      fixture.store,
      'customer_1',
      'key_coupon',
      request,
      pricingFor,
      deterministicDependencies('without-coupon'),
    )).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSE_CONFLICT',
      status: 409,
    })
    expect(fixture.persistCalls).toBe(1)
  })

  it('returns the winner response when a concurrent transaction claims the idempotency key first', async () => {
    const fixture = memoryStore({ loseClaim: true });
    const result = await createCommerceOrder(
      fixture.store, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('race'),
    );

    expect(result.status).toBe(201);
    expect(result.replayed).toBe(true);
    expect(fixture.persistCalls).toBe(1);
  });

  it('rejects zero-payable orders before asking the store to persist', async () => {
    const fixture = memoryStore();
    const zeroPricing: typeof pricingFor = async (input) => ({
      currency: 'USD',
      items: input.items.map((item) => ({
        itemType: 'MEMBERSHIP_PLAN',
        itemRef: item.itemRef,
        itemVersion: '1',
        quantity: item.quantity,
        unitAmountMinor: 0,
        currency: 'USD',
        lineDiscountMinor: 0,
        lineTaxMinor: 0,
        itemSnapshotJson: JSON.stringify({ planId: item.itemRef, planVersion: 1 }),
      })),
    });

    await expect(createCommerceOrder(
      fixture.store, 'customer_1', 'zero_key', request, zeroPricing, deterministicDependencies('zero'),
    )).rejects.toBeInstanceOf(OrderPersistenceError);
    expect(fixture.persistCalls).toBe(0);
  });

  it('fails closed for an in-progress idempotency record', async () => {
    const fixture = memoryStore();
    await createCommerceOrder(
      fixture.store, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('first'),
    );
    const current = fixture.row!;
    current.state = 'IN_PROGRESS';
    const inProgressStore: OrderCreatePersistenceStore = {
      readIdempotencyRow: async () => ({ ...current }),
      persistNewOrder: async () => { throw new Error('an in-progress key must not be written again'); },
    };

    await expect(createCommerceOrder(
      inProgressStore, 'customer_1', 'key_1', request, pricingFor, deterministicDependencies('blocked'),
    )).rejects.toMatchObject({ code: 'IDEMPOTENCY_IN_PROGRESS', status: 409 });
  });
});
