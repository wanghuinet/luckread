/// <reference types="@cloudflare/workers-types" />

import {
  createHyperswitchCustomerInitiatedSetupIntent,
  HyperswitchClientError,
  retrieveHyperswitchPayment,
} from './hyperswitch-client.js';
import {
  PaymentPersistenceError,
  type PaymentAttemptCreation,
  type PaymentAttemptDto,
} from './payment-contracts.js';
import {
  createPaymentAttemptPostgres,
  recordUnconfirmedHyperswitchIntentPostgres,
} from './payment-intent-postgres-persistence.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import {
  getW07PaymentWebhookPostgresPool,
  type W07PaymentMethodReadRuntimeEnv,
} from './neon/payment-method-read-runtime.js';
import {
  getFoundingReservationIdForOrder,
  isFoundingReservationActiveForOrder,
  withActiveFoundingReservationLock,
} from './founding-offer-reservations-postgres.js';
import { getCouponReservationForOrder, getCouponReservationIdForFinanceOrder, withActiveCouponReservationLock } from './coupon-reservations-postgres.js';
import {
  getW07MembershipPostgresPool,
  type W07MembershipDatabaseRuntimeEnv,
} from './neon/membership-database-runtime.js';


type ResolvedProviderConfig = Readonly<{
  environment: 'sandbox' | 'production';
  apiKey: string;
  expectedMerchantId: string;
}>;

type PaymentIntentRuntimeEnv = W07PaymentMethodReadRuntimeEnv & W07MembershipDatabaseRuntimeEnv & Readonly<{
  HYPERSWITCH_ENVIRONMENT?: string | null;
  HYPERSWITCH_API_KEY?: string | null;
  HYPERSWITCH_MERCHANT_ID?: string | null;
}>;

type PaymentIntentRuntimeDependencies = Readonly<{
  createAttempt?: typeof createPaymentAttemptPostgres;
  createProviderIntent?: typeof createHyperswitchCustomerInitiatedSetupIntent;
  retrieveProviderIntent?: typeof retrieveHyperswitchPayment;
  recordIntent?: typeof recordUnconfirmedHyperswitchIntentPostgres;
  getPostgresPool?: (env: PaymentIntentRuntimeEnv) => W07WebhookPostgresPool | undefined;
  getMembershipPostgresPool?: (env: PaymentIntentRuntimeEnv) => W07WebhookPostgresPool | undefined;
}>;

const ORDER_ID_MAX_LENGTH = 255;

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}

function validBoundedText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= maxLength &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function resolveProviderConfig(env: PaymentIntentRuntimeEnv): ResolvedProviderConfig | null {
  const environment = env.HYPERSWITCH_ENVIRONMENT;
  const apiKey = env.HYPERSWITCH_API_KEY;
  const expectedMerchantId = env.HYPERSWITCH_MERCHANT_ID;
  if (
    environment !== 'sandbox' ||
    !validBoundedText(apiKey, 4096) ||
    /[\r\n]/.test(apiKey) ||
    !validBoundedText(expectedMerchantId, 256)
  ) {
    return null;
  }
  return { environment, apiKey, expectedMerchantId };
}

function resolveRoute(request: Request): { orderId: string } | Response | null {
  let segments: string[];
  try {
    segments = new URL(request.url).pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'Invalid payment-intent path');
  }

  if (
    segments[0] !== 'commerce' ||
    segments[1] !== 'orders' ||
    segments.length !== 4 ||
    segments[3] !== 'payment-intent'
  ) {
    return null;
  }
  if (request.method !== 'POST') {
    return errorResponse(404, 'NOT_FOUND', 'Payment-intent endpoint not found');
  }

  const orderId = segments[2];
  if (!validBoundedText(orderId, ORDER_ID_MAX_LENGTH)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Order ID is invalid');
  }
  return { orderId };
}

function mapPersistenceError(error: PaymentPersistenceError): Response {
  const message =
    error.code === 'PRECONDITION_REQUIRED' ? 'Idempotency-Key is required' :
    error.code === 'RESOURCE_NOT_FOUND' ? 'Order not found' :
    error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key was used for a different payment request' :
    error.code === 'CONFLICT' ? 'Payment intent conflicts with the current Order state' :
    error.code === 'VALIDATION_FAILED' ? 'Payment-intent request validation failed' :
    error.code === 'INTEGRITY_VIOLATION' ? 'Payment persistence integrity check failed' :
    'Payment service unavailable';
  return errorResponse(error.status, error.code, message);
}

/**
 * Internal W01 -> W07 checkout-intent operation. The trusted customer identity is
 * derived by W01; amount and currency are read from the customer-owned D1-04
 * Order. Provider network I/O is deliberately outside D1 writes. Only the
 * server-generated payment ID and a deterministic provider idempotency key are
 * sent upstream; provider secrets and client_secret are never persisted.
 *
 * This does not capture funds, confirm an Order, post a ledger entry, grant an
 * entitlement. The customer-present Hyperswitch SDK is responsible for showing
 * the explicit save-method consent choice; this operation alone does not imply consent.
 */
export async function handleCommercePaymentIntentRequest(
  request: Request,
  customerId: string,
  env: PaymentIntentRuntimeEnv,
  dependencies: PaymentIntentRuntimeDependencies = {},
): Promise<Response | null> {
  const route = resolveRoute(request);
  if (route === null) return null;
  if (route instanceof Response) return route;

  if (request.body !== null) {
    try {
      await request.body.cancel();
    } catch {
      // The request is rejected regardless; do not parse or trust a caller body.
    }
    return errorResponse(400, 'VALIDATION_FAILED', 'Payment-intent request must not contain a body');
  }
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) !== 0)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'Payment-intent request must not contain a body');
  }

  const providerConfig = resolveProviderConfig(env);
  if (!providerConfig) {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment provider is not configured');
  }

  try {
    const pool = (dependencies.getPostgresPool ?? getW07PaymentWebhookPostgresPool)(env);
    if (!pool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
    const foundingReservationId = await getFoundingReservationIdForOrder(pool, customerId, route.orderId);
    const couponReservationId = await getCouponReservationIdForFinanceOrder(pool, customerId, route.orderId);
    const membershipPool = foundingReservationId || couponReservationId
      ? (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env)
      : undefined;
    if ((foundingReservationId || couponReservationId) && !membershipPool) {
      throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
    }
    const couponReservation = couponReservationId && membershipPool
      ? await getCouponReservationForOrder(membershipPool, customerId, route.orderId)
      : null;
    if (couponReservationId && (!couponReservation || couponReservation.reservationId !== couponReservationId)) {
      throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500);
    }
    if (couponReservation && couponReservation.state !== 'ORDER_ATTACHED') {
      return errorResponse(409, 'INVALID_STATE', 'Coupon reservation is not eligible for a new payment attempt');
    }
    if (foundingReservationId && (!membershipPool || !await isFoundingReservationActiveForOrder(
      membershipPool, pool, foundingReservationId, route.orderId,
    ))) {
      return errorResponse(409, 'INVALID_STATE', 'Founding membership reservation has expired or is no longer active');
    }
    const createAttempt = dependencies.createAttempt ?? createPaymentAttemptPostgres;
    const createAttemptWhileEligible = (reservationExpired = false) => createAttempt(
      pool,
      customerId,
      route.orderId,
      request.headers.get('Idempotency-Key'),
      providerConfig.expectedMerchantId,
      {
        paymentEnvironment: providerConfig.environment,
        // After hold expiry only the exact existing finance attempt may be replayed.
        ...(reservationExpired ? { allowCreate: false } : {}),
      },
    );
    const createAttemptWithCouponLock = couponReservation && membershipPool
      ? (reservationExpired = false) => withActiveCouponReservationLock(
          membershipPool,
          couponReservation.reservationId,
          route.orderId,
          (couponExpired) => createAttemptWhileEligible(reservationExpired || couponExpired),
          new Date(),
          (result) => result.replayed === true,
        )
      : createAttemptWhileEligible;
    const attempt: PaymentAttemptCreation = foundingReservationId && membershipPool
      ? await withActiveFoundingReservationLock(
          membershipPool,
          foundingReservationId,
          route.orderId,
          createAttemptWithCouponLock,
          new Date(),
          (result) => result.replayed === true,
        )
      : await createAttemptWithCouponLock();

    // Recheck after the finance attempt is durably created. This closes the
    // expiry/reconciliation race between the first eligibility read and attempt
    // persistence; no provider intent is created if the hold was released.
    if (foundingReservationId && (!membershipPool || !await isFoundingReservationActiveForOrder(
      membershipPool, pool, foundingReservationId, route.orderId,
    ))) {
      return errorResponse(409, 'INVALID_STATE', 'Founding membership reservation is no longer active');
    }
    if (couponReservation && membershipPool) {
      const currentCouponReservation = await getCouponReservationForOrder(membershipPool, customerId, route.orderId)
      if (!currentCouponReservation || currentCouponReservation.reservationId !== couponReservation.reservationId ||
          currentCouponReservation.state !== 'ORDER_ATTACHED') {
        return errorResponse(409, 'INVALID_STATE', 'Coupon reservation is no longer active')
      }
    }

    if (!['INITIATING', 'requires_payment_method', 'requires_confirmation'].includes(attempt.payment.status)) {
      return errorResponse(409, 'PAYMENT_STATE_ADVANCED', 'This payment attempt can no longer start checkout');
    }

    // Do not forward a customer-controlled key into a merchant-global provider
    // idempotency namespace. The stable, locally unique payment ID gives every
    // retry of this persisted attempt exactly the same upstream key.
    const providerIdempotencyKey = 'lr_' + attempt.payment.paymentId;
    const createProviderIntent = dependencies.createProviderIntent ?? createHyperswitchCustomerInitiatedSetupIntent;
    const retrieveProviderIntent = dependencies.retrieveProviderIntent ?? retrieveHyperswitchPayment;
    const providerInput = {
      paymentId: attempt.payment.paymentId,
      amount: attempt.payment.amountMinor,
      currency: attempt.payment.currency,
      idempotencyKey: providerIdempotencyKey,
      customerId,
    };
    // A retry may follow a lost HTTP response after Hyperswitch created the
    // intent. Retrieve the stable provider payment first so we can recover its
    // checkout secret without issuing another create request. Only an explicit
    // provider 404 proves that no resource is currently addressable; in that
    // case retry creation with the exact same provider idempotency key.
    const providerPayment = attempt.replayed
      ? await retrieveProviderIntent(providerConfig, attempt.payment.paymentId).catch((error: unknown) => {
          if (error instanceof HyperswitchClientError &&
              error.code === 'UPSTREAM_REJECTED' && error.upstreamStatus === 404) {
            return createProviderIntent(providerConfig, providerInput);
          }
          throw error;
        })
      : await createProviderIntent(providerConfig, providerInput);

    const recordIntent = dependencies.recordIntent ?? recordUnconfirmedHyperswitchIntentPostgres;
    const persisted: PaymentAttemptDto = await recordIntent(
      pool,
      customerId,
      attempt.payment.paymentId,
      providerConfig.expectedMerchantId,
      providerPayment,
    );

    if (
      typeof providerPayment.clientSecret !== 'string' ||
      !validBoundedText(providerPayment.clientSecret, 4096) ||
      typeof providerPayment.sdkAuthorization !== 'string' ||
      !validBoundedText(providerPayment.sdkAuthorization, 4096)
    ) {
      // Never report checkout as ready without a usable secret. The provider
      // intent remains recoverable using the same persisted payment ID/key.
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Checkout details are not available');
    }

    return Response.json(
      {
        data: {
          paymentId: persisted.paymentId,
          orderId: persisted.orderId,
          amountMinor: persisted.amountMinor,
          currency: persisted.currency,
          pricingMode: attempt.pricingMode,
          status: persisted.status,
          version: persisted.version,
          clientSecret: providerPayment.clientSecret,
          sdkAuthorization: providerPayment.sdkAuthorization,
        },
        requestId: 'req_' + crypto.randomUUID(),
      },
      { status: attempt.replayed ? 200 : 201, headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof PaymentPersistenceError) return mapPersistenceError(error);
    if (error instanceof HyperswitchClientError) {
      if (error.code === 'REQUEST_INVALID') {
        return errorResponse(400, 'VALIDATION_FAILED', 'Payment-intent request validation failed');
      }
      if (error.code === 'UPSTREAM_REJECTED') {
        return errorResponse(502, 'PAYMENT_PROVIDER_REJECTED', 'Payment provider rejected the checkout request');
      }
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment provider is temporarily unavailable');
    }
    // Keep adapter/database error objects out of logs and HTTP responses; they
    // may carry provider or infrastructure details.
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment service unavailable');
  }
}
