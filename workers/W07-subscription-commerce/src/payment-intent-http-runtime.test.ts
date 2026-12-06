import { describe, expect, it } from 'vitest';
import {
  handleCommercePaymentIntentRequest,
} from './payment-intent-http-runtime.js';
import {
  HyperswitchClientError,
  type CreateHyperswitchCustomerInitiatedSetupInput,
  type HyperswitchClientConfig,
  type HyperswitchPayment,
} from './hyperswitch-client.js';
import {
  PaymentPersistenceError,
  type PaymentAttemptCreation,
  type PaymentAttemptDto,
} from './payment-contracts.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';

const CUSTOMER_ID = 'verified-user-001';
const ORDER_ID = 'ord_test_001';
const PAYMENT_ID = 'pay_' + 'a'.repeat(26);
const MERCHANT_ID = 'merchant_test';
const CLIENT_IDEMPOTENCY_KEY = 'browser-checkout-001';
const NOW = '2026-10-28T10:00:00.000Z';

const paymentDto: PaymentAttemptDto = {
  paymentId: PAYMENT_ID,
  orderId: ORDER_ID,
  amountMinor: 1299,
  currency: 'USD',
  status: 'INITIATING',
  version: 1,
  providerUpdatedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const providerPayment: HyperswitchPayment = {
  paymentId: PAYMENT_ID,
  merchantId: MERCHANT_ID,
  amount: 1299,
  currency: 'USD',
  status: 'requires_payment_method',
  clientSecret: 'provider-client-secret-test',
  sdkAuthorization: 'cHJvZmlsZV9pZD10ZXN0',
};

type RuntimeDependencies = NonNullable<Parameters<typeof handleCommercePaymentIntentRequest>[3]>;

function createFixture(options: {
  attempt?: PaymentAttemptCreation;
  providerPayment?: HyperswitchPayment;
  createAttemptError?: Error;
  createProviderError?: Error;
  retrieveProviderError?: Error;
  recordIntentError?: Error;
  env?: Record<string, unknown>;
} = {}) {
  const calls = {
    createAttempt: [] as unknown[][],
    createProviderIntent: [] as unknown[][],
    retrieveProviderIntent: [] as unknown[][],
    recordIntent: [] as unknown[][],
  };

  const attempt = options.attempt ?? { payment: paymentDto, replayed: false, pricingMode: 'live' };
  const remotePayment = options.providerPayment ?? providerPayment;
  const pool: W07WebhookPostgresPool = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
      return { rows: [] as Row[], rowCount: 0 };
    },
    async connect() {
      throw new Error('payment intent fixture does not open a transaction');
    },
  };
  const env = {
    W07_DATABASE_DRIVER: 'neon',
    HYPERDRIVE_FINANCE_DB: { connectionString: 'postgresql://test.invalid/luckread_finance' },
    HYPERSWITCH_ENVIRONMENT: 'sandbox',
    HYPERSWITCH_API_KEY: 'sandbox-api-key',
    HYPERSWITCH_MERCHANT_ID: MERCHANT_ID,
    ...options.env,
  } as Parameters<typeof handleCommercePaymentIntentRequest>[2];

  const dependencies: RuntimeDependencies = {
    getPostgresPool: () => pool,
    createAttempt: async (...args) => {
      calls.createAttempt.push(args);
      if (options.createAttemptError) throw options.createAttemptError;
      return attempt;
    },
    createProviderIntent: async (...args) => {
      calls.createProviderIntent.push(args);
      if (options.createProviderError) throw options.createProviderError;
      return remotePayment;
    },
    retrieveProviderIntent: async (...args) => {
      calls.retrieveProviderIntent.push(args);
      if (options.retrieveProviderError) throw options.retrieveProviderError;
      return remotePayment;
    },
    recordIntent: async (...args) => {
      calls.recordIntent.push(args);
      if (options.recordIntentError) throw options.recordIntentError;
      return {
        ...paymentDto,
        status: remotePayment.status,
        version: 2,
        updatedAt: '2026-10-28T10:00:01.000Z',
      };
    },
  };

  return { env, dependencies, calls, pool };
}

function request(options: { body?: string; method?: string; idempotencyKey?: string } = {}): Request {
  const headers = new Headers();
  if (options.idempotencyKey !== undefined) headers.set('Idempotency-Key', options.idempotencyKey);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  return new Request(
    `https://luckread-w07.internal/commerce/orders/${ORDER_ID}/payment-intent`,
    {
      method: options.method ?? 'POST',
      headers,
      ...(options.body !== undefined ? { body: options.body } : {}),
    },
  );
}

describe('W07 internal payment-intent runtime', () => {
  it('does not claim unrelated routes', async () => {
    const fixture = createFixture();
    const unrelated = new Request('https://luckread-w07.internal/commerce/orders', { method: 'POST' });
    await expect(
      handleCommercePaymentIntentRequest(unrelated, CUSTOMER_ID, fixture.env, fixture.dependencies),
    ).resolves.toBeNull();
    expect(fixture.calls.createAttempt).toHaveLength(0);
  });

  it('rejects a caller-supplied body instead of accepting amount or provider fields', async () => {
    const fixture = createFixture();
    const response = await handleCommercePaymentIntentRequest(
      request({ body: JSON.stringify({ amount: 1, currency: 'USD', merchantId: MERCHANT_ID }) }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
    expect(fixture.calls.createAttempt).toHaveLength(0);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
  });

  it('rejects a new payment attempt after the founding reservation window has expired', async () => {
    const fixture = createFixture();
    const financePool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
        if (sql.includes("foundingReservationId")) {
          return { rows: [{ offer_kind: 'FOUNDING', reservation_id: 'fres_0123456789abcdef0123456789abcdef' }] as Row[], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM payments')) return { rows: [] as Row[], rowCount: 0 };
        if (sql.includes('FROM order_lines')) return { rows: [] as Row[], rowCount: 0 };
        throw new Error('unexpected finance query: ' + sql);
      },
      async connect() { throw new Error('no finance transaction expected'); },
    };
    const membershipPool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
        return { rows: [{
          reservation_id: 'fres_0123456789abcdef0123456789abcdef',
          expires_at: '2026-10-28T09:00:00.000Z',
        }] as Row[], rowCount: 1 };
      },
      async connect() { throw new Error('no membership transaction expected'); },
    };
    const dependencies: RuntimeDependencies = {
      ...fixture.dependencies,
      getPostgresPool: () => financePool,
      getMembershipPostgresPool: () => membershipPool,
    };
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      dependencies,
    );
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(fixture.calls.createAttempt).toHaveLength(0);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
  });

  it('replays an existing nonterminal payment after founding hold expiry without creating a new attempt', async () => {
    const fixture = createFixture({ attempt: { payment: paymentDto, replayed: true, pricingMode: 'live' } });
    const reservationId = 'fres_0123456789abcdef0123456789abcdef';
    const financePool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
        if (sql.includes("foundingReservationId")) {
          return { rows: [{ offer_kind: 'FOUNDING', reservation_id: reservationId }] as Row[], rowCount: 1 };
        }
        if (sql.includes('SELECT status FROM payments')) {
          return { rows: [{ status: 'requires_payment_method' }] as Row[], rowCount: 1 };
        }
        if (sql.includes('FROM order_lines')) return { rows: [] as Row[], rowCount: 0 };
        throw new Error('unexpected finance query: ' + sql);
      },
      async connect() { throw new Error('no finance transaction expected'); },
    };
    const membershipPool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
        return { rows: [{
          reservation_id: reservationId,
          expires_at: '2026-10-28T09:00:00.000Z',
        }] as Row[], rowCount: 1 };
      },
      async connect() {
        return {
          async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
            if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
              return { rows: [{
                reservation_id: reservationId,
                plan_id: 'plan_founder', plan_version: 1, subscriber_id: CUSTOMER_ID,
                order_reference: ORDER_ID, state: 'HELD',
                expires_at: '2026-10-28T09:00:00.000Z',
              }] as Row[], rowCount: 1 };
            }
            return { rows: [] as Row[], rowCount: 0 };
          },
          release() {},
        };
      },
    };
    const dependencies: RuntimeDependencies = {
      ...fixture.dependencies,
      getPostgresPool: () => financePool,
      getMembershipPostgresPool: () => membershipPool,
    };
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      dependencies,
    );
    expect(response?.status).toBe(200);
    expect(fixture.calls.createAttempt).toHaveLength(1);
    expect(fixture.calls.createAttempt[0]?.[5]).toMatchObject({
      paymentEnvironment: 'sandbox',
      allowCreate: false,
    });
    expect(fixture.calls.retrieveProviderIntent).toHaveLength(1);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
    expect(fixture.calls.recordIntent).toHaveLength(1);
  });

  it('rechecks the founding hold after payment-attempt persistence before contacting the provider', async () => {
    const fixture = createFixture();
    let membershipReads = 0;
    let reservationLocked = false;
    const financePool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
        if (sql.includes("foundingReservationId")) {
          return { rows: [{ offer_kind: 'FOUNDING', reservation_id: 'fres_0123456789abcdef0123456789abcdef' }] as Row[], rowCount: 1 };
        }
        if (sql.includes('FROM order_lines')) return { rows: [] as Row[], rowCount: 0 };
        throw new Error('unexpected finance query: ' + sql);
      },
      async connect() { throw new Error('no finance transaction expected'); },
    };
    const membershipPool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
        membershipReads += 1;
        return { rows: membershipReads === 1 ? [{
          reservation_id: 'fres_0123456789abcdef0123456789abcdef',
          expires_at: '2099-10-28T09:00:00.000Z',
        }] as Row[] : [] as Row[], rowCount: membershipReads === 1 ? 1 : 0 };
      },
      async connect() {
        return {
          async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
            if (sql.includes('FROM membership_founding_reservations WHERE reservation_id')) {
              reservationLocked = true;
              return { rows: [{
                reservation_id: 'fres_0123456789abcdef0123456789abcdef',
                plan_id: 'plan_founder', plan_version: 1, subscriber_id: CUSTOMER_ID,
                order_reference: ORDER_ID, state: 'HELD',
                expires_at: '2099-10-28T09:00:00.000Z',
              }] as Row[], rowCount: 1 };
            }
            return { rows: [] as Row[], rowCount: 0 };
          },
          release() {},
        };
      },
    };
    const dependencies: RuntimeDependencies = {
      ...fixture.dependencies,
      createAttempt: async (...args) => {
        expect(reservationLocked).toBe(true);
        fixture.calls.createAttempt.push(args);
        return { payment: paymentDto, replayed: false, pricingMode: 'live' };
      },
      getPostgresPool: () => financePool,
      getMembershipPostgresPool: () => membershipPool,
    };
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      dependencies,
    );
    expect(response?.status).toBe(409);
    expect(membershipReads).toBe(2);
    expect(fixture.calls.createAttempt).toHaveLength(1);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
    expect(fixture.calls.recordIntent).toHaveLength(0);
  });

  it('uses server-owned order totals and a stable provider key, persisting before returning checkout data', async () => {
    const fixture = createFixture();
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );

    expect(response?.status).toBe(201);
    expect(fixture.calls.createAttempt).toHaveLength(1);
    expect(fixture.calls.createAttempt[0]?.slice(1)).toEqual([
      CUSTOMER_ID,
      ORDER_ID,
      CLIENT_IDEMPOTENCY_KEY,
      MERCHANT_ID,
      { paymentEnvironment: 'sandbox' },
    ]);
    expect(fixture.calls.createProviderIntent).toHaveLength(1);
    expect(fixture.calls.createProviderIntent[0]?.[0]).toEqual({
      environment: 'sandbox',
      apiKey: 'sandbox-api-key',
      expectedMerchantId: MERCHANT_ID,
    } satisfies HyperswitchClientConfig);
    expect(fixture.calls.createProviderIntent[0]?.[1]).toEqual({
      paymentId: PAYMENT_ID,
      amount: 1299,
      currency: 'USD',
      idempotencyKey: 'lr_' + PAYMENT_ID,
      customerId: CUSTOMER_ID,
    } satisfies CreateHyperswitchCustomerInitiatedSetupInput);
    expect(fixture.calls.recordIntent).toHaveLength(1);

    const body = await response!.json() as { data: Record<string, unknown>; requestId: string };
    expect(body.data).toMatchObject({
      paymentId: PAYMENT_ID,
      orderId: ORDER_ID,
      amountMinor: 1299,
      currency: 'USD',
      status: 'requires_payment_method',
      version: 2,
      clientSecret: 'provider-client-secret-test',
      sdkAuthorization: 'cHJvZmlsZV9pZD10ZXN0',
    });
    expect(body.data).not.toHaveProperty('apiKey');
    expect(body.data).not.toHaveProperty('merchantId');
    expect(body.requestId).toMatch(/^req_/);
  });

  it('holds the coupon reservation row lock across finance payment-attempt persistence', async () => {
    const fixture = createFixture()
    const reservationId = 'cpr_' + 'a'.repeat(32)
    const reservation = {
      reservation_id: reservationId,
      coupon_id: 'cpc_' + 'b'.repeat(32),
      coupon_version: 1,
      issuer_type: 'CREATOR',
      issuer_id: 'creator_001',
      discount_method: 'FIXED_AMOUNT',
      discount_value: 200,
      refund_policy: 'NO_RESTORE',
      buyer_id: CUSTOMER_ID,
      product_type: 'MEMBERSHIP_PLAN',
      item_ref: 'plan_' + 'c'.repeat(64),
      item_version: '1',
      market_code: 'US-CA',
      currency: 'USD',
      subtotal_minor: 1299,
      discount_minor: 200,
      state: 'ORDER_ATTACHED',
      order_id: ORDER_ID,
      expires_at: '2099-01-01T00:00:00.000Z',
      version: 2,
    }
    const snapshot = JSON.stringify({
      luckreadCoupon: {
        reservationId,
        couponId: reservation.coupon_id,
        couponVersion: 1,
        discountMinor: 200,
        subtotalMinor: 1299,
        currency: 'USD',
        marketCode: 'US-CA',
      },
    })
    const financePool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
        if (sql.includes('foundingReservationId')) return { rows: [] as Row[], rowCount: 0 }
        if (sql.includes('FROM order_lines')) return { rows: [{ item_snapshot_json: snapshot }] as Row[], rowCount: 1 }
        throw new Error('unexpected finance query: ' + sql)
      },
      async connect() { throw new Error('no finance transaction expected'); },
    }
    const membershipCalls: string[] = []
    let lockOpen = false
    const membershipPool: W07WebhookPostgresPool = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
        return { rows: [reservation] as Row[], rowCount: 1 }
      },
      async connect() {
        return {
          async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string) {
            membershipCalls.push(sql)
            if (sql === 'BEGIN') lockOpen = true
            if (sql === 'COMMIT' || sql === 'ROLLBACK') lockOpen = false
            return { rows: [reservation] as Row[], rowCount: 1 }
          },
          release() {},
        }
      },
    }
    const dependencies: RuntimeDependencies = {
      ...fixture.dependencies,
      getPostgresPool: () => financePool,
      getMembershipPostgresPool: () => membershipPool,
      createAttempt: async (...args) => {
        expect(lockOpen).toBe(true)
        fixture.calls.createAttempt.push(args)
        return { payment: paymentDto, replayed: false, pricingMode: 'live' }
      },
    }
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      dependencies,
    )
    expect(response?.status).toBe(201)
    expect(membershipCalls[0]).toBe('BEGIN')
    expect(membershipCalls.some((sql) => sql.includes('FROM coupon_reservations') && sql.includes('FOR UPDATE'))).toBe(true)
    expect(membershipCalls.at(-1)).toBe('COMMIT')
    expect(fixture.calls.createProviderIntent).toHaveLength(1)
  })

  it('uses the native D1-04 PostgreSQL pool for payment-attempt creation and intent persistence', async () => {
    const fixture = createFixture();
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }), CUSTOMER_ID, fixture.env, fixture.dependencies,
    );
    expect(response?.status).toBe(201);
    expect(fixture.calls.createAttempt[0]?.[0]).toBe(fixture.pool);
    expect(fixture.calls.recordIntent[0]?.[0]).toBe(fixture.pool);
  });

  it('retrieves the existing provider intent on a client retry and returns HTTP 200 for replay', async () => {
    const fixture = createFixture({
      attempt: {
        payment: { ...paymentDto, status: 'requires_payment_method', version: 2 },
        replayed: true,
        pricingMode: 'live',
      },
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(fixture.calls.retrieveProviderIntent[0]).toEqual([
      {
        environment: 'sandbox',
        apiKey: 'sandbox-api-key',
        expectedMerchantId: MERCHANT_ID,
      },
      PAYMENT_ID,
    ]);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
  });

  it('recreates a replayed provider intent only after an explicit provider 404, reusing its idempotency key', async () => {
    const fixture = createFixture({
      attempt: { payment: paymentDto, replayed: true, pricingMode: 'live' },
      retrieveProviderError: new HyperswitchClientError('UPSTREAM_REJECTED', 'not found', 404),
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(fixture.calls.retrieveProviderIntent).toHaveLength(1);
    expect(fixture.calls.createProviderIntent[0]?.[1]).toMatchObject({
      paymentId: PAYMENT_ID,
      idempotencyKey: 'lr_' + PAYMENT_ID,
      customerId: CUSTOMER_ID,
    });
  });

  it('does not create a second provider intent when replay reconciliation is temporarily unavailable', async () => {
    const fixture = createFixture({
      attempt: { payment: paymentDto, replayed: true, pricingMode: 'live' },
      retrieveProviderError: new HyperswitchClientError('UPSTREAM_UNAVAILABLE', 'temporary outage'),
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    expect(fixture.calls.retrieveProviderIntent).toHaveLength(1);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
    expect(fixture.calls.recordIntent).toHaveLength(0);
  });

  it('does not re-open a payment attempt whose state has advanced', async () => {
    const fixture = createFixture({
      attempt: { payment: { ...paymentDto, status: 'succeeded', version: 3 }, replayed: true, pricingMode: 'live' },
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({ error: { code: 'PAYMENT_STATE_ADVANCED' } });
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
  });

  it('returns a sanitized 503 when the provider is unavailable and never returns a client secret', async () => {
    const fixture = createFixture({
      createProviderError: new HyperswitchClientError('UPSTREAM_UNAVAILABLE', 'sanitized test error'),
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    const body = await response!.text();
    expect(body).toContain('SERVICE_UNAVAILABLE');
    expect(body).not.toContain('sandbox-api-key');
    expect(body).not.toContain('provider-client-secret-test');
  });

  it('does not claim checkout readiness when the provider omits client_secret', async () => {
    const fixture = createFixture({ providerPayment: { ...providerPayment, clientSecret: null } });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    expect(fixture.calls.recordIntent).toHaveLength(1);
    expect((await response!.text())).not.toContain('clientSecret');
  });


  it('does not claim native checkout readiness when Hyperswitch omits sdk_authorization', async () => {
    const fixture = createFixture({
      providerPayment: { ...providerPayment, sdkAuthorization: null },
    });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    const body = await response!.text();
    expect(body).not.toContain('sdkAuthorization');
    expect(body).not.toContain('cHJvZmlsZV9pZD10ZXN0');
  });

  it('rejects production payment intents while seller-of-record remains unapproved', async () => {
    const fixture = createFixture({ env: { HYPERSWITCH_ENVIRONMENT: 'production' } });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
    expect(fixture.calls.createAttempt).toHaveLength(0);
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
    expect(fixture.calls.recordIntent).toHaveLength(0);
  });

  it('fails closed before creating a local payment attempt when provider config is missing', async () => {
    const fixture = createFixture({ env: { HYPERSWITCH_API_KEY: undefined } });
    const response = await handleCommercePaymentIntentRequest(
      request({ idempotencyKey: CLIENT_IDEMPOTENCY_KEY }),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(503);
    expect(fixture.calls.createAttempt).toHaveLength(0);
  });

  it('maps idempotency preconditions to a safe client error', async () => {
    const fixture = createFixture({
      createAttemptError: new PaymentPersistenceError('PRECONDITION_REQUIRED', 428),
    });
    const response = await handleCommercePaymentIntentRequest(
      request(),
      CUSTOMER_ID,
      fixture.env,
      fixture.dependencies,
    );
    expect(response?.status).toBe(428);
    expect(await response?.json()).toMatchObject({ error: { code: 'PRECONDITION_REQUIRED' } });
    expect(fixture.calls.createProviderIntent).toHaveLength(0);
  });
});
