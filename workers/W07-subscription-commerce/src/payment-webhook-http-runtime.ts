/// <reference types="@cloudflare/workers-types" />

import { readBoundedProviderWebhookBody } from './provider-webhook-body.js'
import {
  PaymentPersistenceError,
  type WebhookReceiptResult,
} from './payment-contracts.js';
import {
  syncRenewalCycleOutcomeForPayment,
  syncPendingRenewalOutcomes,
  type RenewalOutcomeSyncResult,
} from './subscription-renewal-outcome.js';
import {
  fulfillPaidMembershipOrder,
  type PaidMembershipPurchaseFulfillmentResult,
} from './paid-membership-order-fulfillment.js';
import {
  getW07MembershipPostgresPool,
  type W07MembershipDatabaseRuntimeEnv,
} from './neon/membership-database-runtime.js';
import {
  getW07PaymentWebhookPostgresPool,
  type W07PaymentMethodReadRuntimeEnv,
} from './neon/payment-method-read-runtime.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import { receiveHyperswitchRefundWebhookPostgres } from './refund-webhook-postgres-persistence.js';
import { reconcileSucceededRefundSourceGrants, reconcileLostDisputeSourceGrants, type RefundSourceGrantReconciliationResult } from './refund-source-grant-reconciliation.js';
import { receiveHyperswitchPaymentWebhookPostgres } from './payment-webhook-payment-postgres.js';
import { receiveHyperswitchMandateWebhookPostgres } from './mandate-webhook-postgres-persistence.js'
import { receiveHyperswitchDisputeWebhookPostgres } from './dispute-webhook-postgres-persistence.js';
import { getCouponReservationForVerifiedPayment, commitCouponRedemption, releaseCouponReservationAfterFinanceTerminal, type CouponReservation } from './coupon-reservations-postgres.js';
import { issueReceiptForPaidPaymentPostgres } from './billing-document-postgres-persistence.js';
import { expirePendingSubscriptionPlanUpgradeForPaymentPostgres } from './subscription-plan-upgrade-expiry-postgres.js';
import { commitFoundingReservationForVerifiedPayment, releaseFoundingReservationForUnpaidPayment } from './founding-offer-reservations-postgres.js';
import { confirmMembershipGiftPaymentForVerifiedPayment } from './membership-gift-store-postgres.js';
import { reconcileSucceededMembershipGiftRefund, type GiftRefundResult } from './membership-gift-refund-reconciliation.js';

type HyperswitchWebhookRuntimeEnv =
  Pick<W07PaymentMethodReadRuntimeEnv, 'W07_DATABASE_DRIVER' | 'HYPERDRIVE_FINANCE_DB'> &
  W07MembershipDatabaseRuntimeEnv &
  Readonly<{
    W06_GOVERNANCE?: Fetcher;
    HYPERSWITCH_WEBHOOK_SECRET?: string | null;
    HYPERSWITCH_MERCHANT_ID?: string | null;
  }>;

type RenewalPendingRecoveryResult = Readonly<{
  scanned: number;
  applied: number;
  reconciliationRequired: number;
  pendingRetry: number;
}>;

type HyperswitchWebhookRuntimeDependencies = Readonly<{
  getWebhookPostgresPool?: (env: HyperswitchWebhookRuntimeEnv) => W07WebhookPostgresPool | undefined;
  getMembershipPostgresPool?: (env: HyperswitchWebhookRuntimeEnv) => W07WebhookPostgresPool | undefined;
  receiveRefundWebhookPostgres?: typeof receiveHyperswitchRefundWebhookPostgres;
  reconcileRefundSourceGrants?: typeof reconcileSucceededRefundSourceGrants;
  reconcileGiftRefund?: typeof reconcileSucceededMembershipGiftRefund;
  reconcileDisputeSourceGrants?: typeof reconcileLostDisputeSourceGrants;
  receivePaymentWebhookPostgres?: typeof receiveHyperswitchPaymentWebhookPostgres;
  receiveMandateWebhookPostgres?: typeof receiveHyperswitchMandateWebhookPostgres;
  receiveDisputeWebhookPostgres?: typeof receiveHyperswitchDisputeWebhookPostgres;
  issueReceiptPostgres?: typeof issueReceiptForPaidPaymentPostgres;
  syncRenewalOutcome?: typeof syncRenewalCycleOutcomeForPayment;
  syncPendingOutcomes?: typeof syncPendingRenewalOutcomes;
  fulfillPaidOrder?: typeof fulfillPaidMembershipOrder;
  commitFoundingReservation?: typeof commitFoundingReservationForVerifiedPayment;
  releaseFoundingReservation?: typeof releaseFoundingReservationForUnpaidPayment;
  expirePendingPlanUpgradePostgres?: typeof expirePendingSubscriptionPlanUpgradeForPaymentPostgres;
  getCouponReservation?: typeof getCouponReservationForVerifiedPayment;
  commitCouponRedemption?: typeof commitCouponRedemption;
  releaseCouponReservation?: typeof releaseCouponReservationAfterFinanceTerminal;
  writeCouponAudit?: typeof writeCouponWebhookAudit;
  resolveSucceededRefundPaymentId?: typeof paymentIdForSucceededRefund;
}>;

const WEBHOOK_PATH = '/internal/webhooks/hyperswitch';
const SIGNATURE_HEADER = 'X-Webhook-Signature-512';

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}

function nonBlank(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

async function writeCouponWebhookAudit(
  env: HyperswitchWebhookRuntimeEnv,
  reservation: CouponReservation,
  operation: 'REDEEMED' | 'RELEASED' | 'REFUND_NO_RESTORE' | 'DISPUTE_NO_RESTORE',
  eventSuffix = reservation.reservationId,
): Promise<string> {
  const w06 = env.W06_GOVERNANCE
  if (!w06 || !reservation.orderId) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
  const eventId = 'evt_coupon_' + operation.toLowerCase() + '_' + eventSuffix
  const response = await w06.fetch(new Request('https://luckread-w06.internal/internal/audit-events/coupon-operation', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W07',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Principal-User-Id': 'W07_SYSTEM',
      'X-LuckRead-Principal-Layer': 'L7',
      'X-LuckRead-Correlation-Id': 'corr_' + reservation.reservationId,
      'X-LuckRead-Request-Id': 'req_' + reservation.reservationId,
    },
    body: JSON.stringify({
      eventId,
      targetType: 'CouponReservation',
      targetId: reservation.reservationId,
      couponId: reservation.couponId,
      couponVersion: reservation.couponVersion,
      operation,
      issuerType: reservation.issuerType,
      productType: reservation.productType,
      scopeRef: reservation.itemRef,
      currency: reservation.currency,
      discountMethod: reservation.discountMethod,
      discountValue: reservation.discountValue,
      subtotalMinor: reservation.subtotalMinor,
      discountMinor: reservation.discountMinor,
      marketCode: reservation.marketCode,
      orderId: reservation.orderId,
      occurredAt: new Date().toISOString(),
    }),
  }))
  const value: unknown = await response.json().catch(() => null)
  if ((response.status !== 200 && response.status !== 201) || !value ||
      typeof value !== 'object' || Array.isArray(value) ||
      (value as Record<string, unknown>).eventId !== eventId ||
      (value as Record<string, unknown>).targetId !== reservation.reservationId) {
    throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
  }
  return eventId
}

function receiptResponse(
  result: WebhookReceiptResult,
  subscriptionSync?: RenewalOutcomeSyncResult,
  pendingRecovery?: RenewalPendingRecoveryResult,
  purchaseFulfillment?: PaidMembershipPurchaseFulfillmentResult,
): Response {
  // Neon finance receipt application and membership subscription synchronization form a
  // retryable cross-domain saga. A durable receipt can be acknowledged as 202 when the
  // entitlement-affecting Subscription state or bounded recovery batch needs work.
  const subscriptionSyncNeedsWork = subscriptionSync?.outcome === 'RECONCILIATION_REQUIRED' ||
    subscriptionSync?.outcome === 'PENDING_RETRY';
  const pendingRecoveryNeedsWork = (pendingRecovery?.reconciliationRequired ?? 0) > 0 ||
    (pendingRecovery?.pendingRetry ?? 0) > 0;
  const purchaseFulfillmentNeedsWork = purchaseFulfillment?.outcome === 'RECONCILIATION_REQUIRED';
  const status = !subscriptionSyncNeedsWork && !pendingRecoveryNeedsWork && !purchaseFulfillmentNeedsWork &&
    (result.outcome === 'APPLIED' || result.outcome === 'DUPLICATE') ? 200 : 202;
  return Response.json(
    {
      data: {
        outcome: result.outcome,
        eventId: result.eventId,
        receiptId: result.receiptId,
        state: result.state,
        payloadSha256: result.payloadSha256,
        ...(result.conflictId ? { conflictId: result.conflictId } : {}),
        ...(subscriptionSync ? {
          subscriptionSync: subscriptionSync.outcome,
          ...(subscriptionSync.reasonCode ? { subscriptionSyncReason: subscriptionSync.reasonCode } : {}),
          ...(subscriptionSync.subscriptionId ? { subscriptionId: subscriptionSync.subscriptionId } : {}),
        } : {}),
        ...(pendingRecovery ? { pendingRenewalRecovery: pendingRecovery } : {}),
        ...(purchaseFulfillment ? {
          membershipPurchaseFulfillment: {
            outcome: purchaseFulfillment.outcome,
            fulfilledCount: purchaseFulfillment.fulfilledCount,
            ...(purchaseFulfillment.reasonCode ? { reasonCode: purchaseFulfillment.reasonCode } : {}),
          },
        } : {}),
      },
      requestId: 'req_' + crypto.randomUUID(),
    },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}

function isSignedPaymentSucceededEvent(rawBody: ArrayBuffer): boolean {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    return (parsed as Record<string, unknown>).event_type === 'payment_succeeded';
  } catch {
    return false;
  }
}

function isSignedUnpaidTerminalPaymentEvent(rawBody: ArrayBuffer): boolean {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    const eventType = (parsed as Record<string, unknown>).event_type;
    return eventType === 'payment_failed' || eventType === 'payment_cancelled' || eventType === 'payment_expired';
  } catch {
    return false;
  }
}

function disputeLostPaymentFromSignedPayload(rawBody: ArrayBuffer): Readonly<{ paymentId: string; amountMinor: number; currency: string }> | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const envelope = parsed as Record<string, unknown>;
    const content = typeof envelope.content === 'object' && envelope.content !== null &&
      !Array.isArray(envelope.content) ? envelope.content as Record<string, unknown> : null;
    const resource = typeof content?.object === 'object' && content.object !== null &&
      !Array.isArray(content.object) ? content.object as Record<string, unknown> : null;
    const paymentId = resource?.payment_id;
    const amountMinor = resource?.amount;
    const currency = resource?.currency;
    return envelope.event_type === 'dispute_lost' && content?.type === 'dispute_details' &&
      typeof paymentId === 'string' && /^pay_[A-Za-z0-9]{26}$/.test(paymentId) &&
      typeof amountMinor === 'number' && Number.isSafeInteger(amountMinor) && amountMinor > 0 &&
      typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
      ? { paymentId, amountMinor, currency } : null;
  } catch {
    return null;
  }
}

function isSignedRefundSucceededEvent(rawBody: ArrayBuffer): boolean {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody))
    return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
      (parsed as Record<string, unknown>).event_type === 'refund_succeeded'
  } catch {
    return false
  }
}

async function paymentIdForSucceededRefund(
  financePool: W07WebhookPostgresPool,
  refundId: string,
  merchantId: string,
): Promise<string | null> {
  const result = await financePool.query<{ payment_id: string; status: string }>(
    "SELECT payment_id, status FROM refunds WHERE refund_id = $1 AND provider = 'hyperswitch' AND merchant_id = $2 LIMIT 1",
    [refundId, merchantId],
  )
  const row = result.rows[0]
  if (!row || row.status !== 'SUCCEEDED') return null
  if (typeof row.payment_id !== 'string' || !/^pay_[A-Za-z0-9]{26}$/.test(row.payment_id)) {
    throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
  }
  return row.payment_id
}

function refundIdFromSignedPayload(rawBody: ArrayBuffer): string | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const envelope = parsed as Record<string, unknown>;
    const content = typeof envelope.content === 'object' && envelope.content !== null &&
      !Array.isArray(envelope.content) ? envelope.content as Record<string, unknown> : null;
    const resource = typeof content?.object === 'object' && content.object !== null &&
      !Array.isArray(content.object) ? content.object as Record<string, unknown> : null;
    const eventType = envelope.event_type;
    const refundId = resource?.refund_id;
    return eventType === 'refund_succeeded' && content?.type === 'refund_details' &&
      typeof refundId === 'string' && /^ref_[A-Za-z0-9]{26}$/.test(refundId) ? refundId : null;
  } catch {
    return null;
  }
}

function paymentIdFromSignedPayload(rawBody: ArrayBuffer): string | null {
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const envelope = parsed as Record<string, unknown>;
    const content = typeof envelope.content === 'object' && envelope.content !== null &&
      !Array.isArray(envelope.content)
      ? envelope.content as Record<string, unknown>
      : null;
    const contentType = envelope.content_type ?? content?.type;
    const resourceValue = envelope.resource ?? content?.object;
    if (contentType !== 'payment_details' ||
        typeof resourceValue !== 'object' || resourceValue === null || Array.isArray(resourceValue)) return null;
    const paymentId = (resourceValue as Record<string, unknown>).payment_id;
    return typeof paymentId === 'string' && /^pay_[A-Za-z0-9]{26}$/.test(paymentId) ? paymentId : null;
  } catch {
    return null;
  }
}

/**
 * Private W01 → W07 provider callback receiver. W01 only relays bounded raw
 * bytes and the provider signature. W07 owns HMAC verification, event identity,
 * replay/conflict persistence, and payment state application. This endpoint
 * never accepts browser-authenticated principal headers and does not enable
 * order capture, ledger posting, or subscription entitlement grants by itself.
 */
export async function handleHyperswitchWebhookRequest(
  request: Request,
  env: HyperswitchWebhookRuntimeEnv,
  dependencies: HyperswitchWebhookRuntimeDependencies = {},
): Promise<Response | null> {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return errorResponse(400, 'WEBHOOK_REJECTED', 'Webhook request URL is invalid');
  }
  if (url.pathname !== WEBHOOK_PATH) return null;
  if (request.method !== 'POST') {
    return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  }

  if (
    request.headers.get('X-LuckRead-Caller') !== 'W01' ||
    request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
    !nonBlank(request.headers.get('X-LuckRead-Correlation-Id'), 256)
  ) {
    return errorResponse(403, 'PERMISSION_DENIED', 'Webhook transport is not authorized');
  }

  if (
    env.W07_DATABASE_DRIVER?.trim().toLowerCase() !== 'neon' ||
    !nonBlank(env.HYPERSWITCH_WEBHOOK_SECRET, 4096) ||
    !nonBlank(env.HYPERSWITCH_MERCHANT_ID, 256)
  ) {
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment webhook is not configured');
  }

  const rawBody = await readBoundedProviderWebhookBody(request, errorResponse);
  if (rawBody instanceof Response) return rawBody;

  try {
    const webhookInput = {
      rawBody,
      signatureHeader: request.headers.get(SIGNATURE_HEADER),
      webhookSecret: env.HYPERSWITCH_WEBHOOK_SECRET,
      expectedMerchantId: env.HYPERSWITCH_MERCHANT_ID,
    };
    const postgresPool = (dependencies.getWebhookPostgresPool ?? getW07PaymentWebhookPostgresPool)(env);
    if (!postgresPool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);

    const nativeRefund = await (dependencies.receiveRefundWebhookPostgres ?? receiveHyperswitchRefundWebhookPostgres)(
      postgresPool,
      webhookInput,
    );
    const nativeMandate = nativeRefund
      ? null
      : await (dependencies.receiveMandateWebhookPostgres ?? receiveHyperswitchMandateWebhookPostgres)(
        postgresPool,
        webhookInput,
      );
    const nativeDispute = nativeRefund || nativeMandate
      ? null
      : await (dependencies.receiveDisputeWebhookPostgres ?? receiveHyperswitchDisputeWebhookPostgres)(
        postgresPool,
        webhookInput,
      );
    const nativePayment = nativeRefund || nativeMandate || nativeDispute
      ? null
      : await (dependencies.receivePaymentWebhookPostgres ?? receiveHyperswitchPaymentWebhookPostgres)(
        postgresPool,
        webhookInput,
      );

    let result: WebhookReceiptResult;
    if (nativeRefund) {
      result = nativeRefund;
    } else if (nativeMandate) {
      result = nativeMandate;
    } else if (nativeDispute) {
      result = nativeDispute;
    } else if (nativePayment) {
      result = nativePayment;
    } else {
      throw new PaymentPersistenceError('WEBHOOK_REJECTED', 400);
    }

    // The native PostgreSQL Store has verified the exact raw-body signature and
    // committed its provider receipt before any payment-only post-commit saga runs.
    let subscriptionSync: RenewalOutcomeSyncResult | undefined;
    let pendingRecovery: RenewalPendingRecoveryResult | undefined;
    let purchaseFulfillment: PaidMembershipPurchaseFulfillmentResult | undefined;
    let refundGrantReconciliation: RefundSourceGrantReconciliationResult | undefined;
    let giftRefundReconciliation: GiftRefundResult | undefined;
    let disputeGrantReconciliation: RefundSourceGrantReconciliationResult | undefined;
    const refundId = nativeRefund ? refundIdFromSignedPayload(rawBody) : null;
    if (refundId) {
      const membershipPool = (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env);
      if (!membershipPool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      refundGrantReconciliation = await (dependencies.reconcileRefundSourceGrants ?? reconcileSucceededRefundSourceGrants)(
        postgresPool,
        membershipPool,
        refundId,
      );
      // The finance receipt is already durable. A failed source-scoped Grant
      // reconciliation must remain retryable: return 503 so the provider retries
      // the same signed event, whose duplicate receipt re-enters this idempotent saga.
      if (refundGrantReconciliation.outcome === 'RECONCILIATION_REQUIRED') {
        throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      }
      giftRefundReconciliation = await (dependencies.reconcileGiftRefund ?? reconcileSucceededMembershipGiftRefund)(
        postgresPool, membershipPool, refundId, env.HYPERSWITCH_MERCHANT_ID!, new Date().toISOString(),
      );
      if (giftRefundReconciliation.outcome === 'RECONCILIATION_REQUIRED') {
        throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      }
    }
    const disputedPayment = nativeDispute ? disputeLostPaymentFromSignedPayload(rawBody) : null;
    if (disputedPayment) {
      const membershipPool = (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env);
      if (!membershipPool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      disputeGrantReconciliation = await (dependencies.reconcileDisputeSourceGrants ?? reconcileLostDisputeSourceGrants)(
        postgresPool,
        membershipPool,
        disputedPayment.paymentId,
        env.HYPERSWITCH_MERCHANT_ID!,
        disputedPayment.amountMinor,
        disputedPayment.currency,
      );
      // As with refunds, a durable dispute receipt is not completion until the
      // exact source-scoped Grant reconciliation has converged. Retry the signed
      // provider event rather than acknowledging an unresolved entitlement state.
      if (disputeGrantReconciliation.outcome === 'RECONCILIATION_REQUIRED') {
        throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      }
    }
    // Paid refunds and lost disputes never restore coupon capacity under V1 NO_RESTORE.
    // Persist immutable W06 evidence only; do not mutate redeemed counters.
    if ((refundId && isSignedRefundSucceededEvent(rawBody)) || disputedPayment) {
      const couponMembershipPool = (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env)
      if (!couponMembershipPool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
      if (refundId && isSignedRefundSucceededEvent(rawBody)) {
        const refundPaymentId = await (dependencies.resolveSucceededRefundPaymentId ?? paymentIdForSucceededRefund)(postgresPool, refundId, env.HYPERSWITCH_MERCHANT_ID!)
        if (refundPaymentId) {
          const reservation = await (dependencies.getCouponReservation ?? getCouponReservationForVerifiedPayment)(
            postgresPool, couponMembershipPool, refundPaymentId, env.HYPERSWITCH_MERCHANT_ID!, ['succeeded'],
          )
          if (reservation) await (dependencies.writeCouponAudit ?? writeCouponWebhookAudit)(env, reservation, 'REFUND_NO_RESTORE', refundId)
        }
      }
      if (disputedPayment) {
        const reservation = await (dependencies.getCouponReservation ?? getCouponReservationForVerifiedPayment)(
          postgresPool, couponMembershipPool, disputedPayment.paymentId, env.HYPERSWITCH_MERCHANT_ID!,
          ['succeeded', 'disputed'],
          { amountMinor: disputedPayment.amountMinor, currency: disputedPayment.currency },
        )
        if (reservation) await (dependencies.writeCouponAudit ?? writeCouponWebhookAudit)(env, reservation, 'DISPUTE_NO_RESTORE', disputedPayment.paymentId)
      }
    }

    const paymentId = (result.outcome === 'APPLIED' || result.outcome === 'DUPLICATE')
      ? paymentIdFromSignedPayload(rawBody)
      : null;
    if (paymentId && (isSignedPaymentSucceededEvent(rawBody) || isSignedUnpaidTerminalPaymentEvent(rawBody))) {
      const couponMembershipPool = (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env)
      if (!couponMembershipPool) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
      const couponReservation = await (dependencies.getCouponReservation ?? getCouponReservationForVerifiedPayment)(
        postgresPool,
        couponMembershipPool,
        paymentId,
        env.HYPERSWITCH_MERCHANT_ID!,
        isSignedPaymentSucceededEvent(rawBody)
          ? ['succeeded']
          : ['failed', 'cancelled', 'expired'],
      )
      if (couponReservation) {
        if (!couponReservation.orderId) throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
        if (isSignedPaymentSucceededEvent(rawBody)) {
          const w06AuditEventId = await (dependencies.writeCouponAudit ?? writeCouponWebhookAudit)(env, couponReservation, 'REDEEMED')
          await (dependencies.commitCouponRedemption ?? commitCouponRedemption)(couponMembershipPool, {
            reservationId: couponReservation.reservationId,
            orderId: couponReservation.orderId,
            actorId: 'W07_SYSTEM',
            requestId: 'req_' + couponReservation.reservationId,
            correlationId: 'corr_' + couponReservation.reservationId,
            w06AuditEventId,
          })
        } else {
          const w06AuditEventId = await (dependencies.writeCouponAudit ?? writeCouponWebhookAudit)(env, couponReservation, 'RELEASED')
          await (dependencies.releaseCouponReservation ?? releaseCouponReservationAfterFinanceTerminal)(couponMembershipPool, postgresPool, {
            reservationId: couponReservation.reservationId,
            orderId: couponReservation.orderId,
            actorId: 'W07_SYSTEM',
            requestId: 'req_' + couponReservation.reservationId,
            correlationId: 'corr_' + couponReservation.reservationId,
            w06AuditEventId,
          })
        }
      }
    }
    if (paymentId) {
      if (isSignedPaymentSucceededEvent(rawBody)) {
        await confirmMembershipGiftPaymentForVerifiedPayment(
          () => (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env),
          postgresPool, {
          paymentId,
          merchantId: env.HYPERSWITCH_MERCHANT_ID!,
          correlationId: request.headers.get('X-LuckRead-Correlation-Id')!,
          now: new Date().toISOString(),
        });
        // A receipt is created only after the native PostgreSQL Store has verified
        // the raw HMAC signature and durably committed the successful Payment state.
        // Duplicate signed events safely retry a previously interrupted receipt.
        const issueReceipt = dependencies.issueReceiptPostgres ?? issueReceiptForPaidPaymentPostgres;
        await issueReceipt(postgresPool, paymentId, env.HYPERSWITCH_MERCHANT_ID);
      }
      const sync = dependencies.syncRenewalOutcome ?? syncRenewalCycleOutcomeForPayment;
      const renewalEnv = { ...env, W06_GOVERNANCE: env.W06_GOVERNANCE };
      subscriptionSync = await sync(
        renewalEnv,
        paymentId,
        env.HYPERSWITCH_MERCHANT_ID,
      );

      // Signed provider outcomes are durable in the Neon finance store. Expire only a
      // matching unpaid plan-upgrade reservation when the stored Payment is terminally failed.
      const financePool = postgresPool;
      const membershipPool = (dependencies.getMembershipPostgresPool ?? getW07MembershipPostgresPool)(env);
      if (!financePool || !membershipPool) {
        throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503);
      }
      const expireUpgrade = dependencies.expirePendingPlanUpgradePostgres ??
        expirePendingSubscriptionPlanUpgradeForPaymentPostgres;
      await expireUpgrade(financePool, membershipPool, paymentId, env.HYPERSWITCH_MERCHANT_ID);

      // Free an unpaid founding hold only after the finance database confirms
      // the provider's terminal failed/cancelled/expired payment state.
      if (isSignedUnpaidTerminalPaymentEvent(rawBody)) {
        const releaseFounding = dependencies.releaseFoundingReservation ??
          releaseFoundingReservationForUnpaidPayment;
        await releaseFounding(membershipPool, financePool, paymentId, env.HYPERSWITCH_MERCHANT_ID);
      }

      // Initial creator-membership purchases have no renewal-cycle row. Only a
      // verified payment_succeeded event may fulfill one, and fulfillment reads
      // the durable Neon finance Payment + Order + immutable OrderLine snapshot
      // before performing an idempotent scoped transition in the Neon membership store.
      if (subscriptionSync.outcome === 'NO_RENEWAL_CYCLE' && isSignedPaymentSucceededEvent(rawBody)) {
        // Commit the founding seat before granting subscription access. The helper
        // returns null for ordinary plans; for founding orders it verifies the
        // reservation identity in the immutable order snapshot and finance state.
        // If commit fails, do not fulfill the subscription; the signed webhook retries.
        const commitFounding = dependencies.commitFoundingReservation ??
          commitFoundingReservationForVerifiedPayment;
        await commitFounding(
          membershipPool,
          postgresPool,
          paymentId,
          env.HYPERSWITCH_MERCHANT_ID,
          result.eventId,
        );

        const fulfill = dependencies.fulfillPaidOrder ?? fulfillPaidMembershipOrder;
        purchaseFulfillment = await fulfill(renewalEnv, paymentId, env.HYPERSWITCH_MERCHANT_ID);
      }

      // A verified terminal renewal payment is an existing, trusted execution
      // opportunity to drain a small bounded batch of older Neon finance ->
      // Neon membership outcome-sync work. This is recovery only: it does not
      // schedule new charges and does not create a new provider charge.
      if (subscriptionSync.outcome === 'APPLIED' || subscriptionSync.outcome === 'ALREADY_APPLIED') {
        const recover = dependencies.syncPendingOutcomes ?? syncPendingRenewalOutcomes;
        pendingRecovery = await recover(renewalEnv, { limit: 10 });
      }
    }
    const response = receiptResponse(result, subscriptionSync, pendingRecovery, purchaseFulfillment);
    if (!refundGrantReconciliation && !giftRefundReconciliation && !disputeGrantReconciliation) return response;
    const body = await response.json() as Record<string, unknown>;
    const data = typeof body.data === 'object' && body.data !== null ? body.data as Record<string, unknown> : {};
    return Response.json({
      ...body,
      data: {
        ...data,
        ...(refundGrantReconciliation ? { refundGrantReconciliation } : {}),
        ...(giftRefundReconciliation && giftRefundReconciliation.outcome !== 'NOT_GIFT' ? { giftRefundReconciliation } : {}),
        ...(disputeGrantReconciliation ? { disputeGrantReconciliation } : {}),
      },
    }, { status: response.status, headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (error instanceof PaymentPersistenceError) {
      if (error.code === 'INVALID_SIGNATURE') {
        return errorResponse(401, 'INVALID_SIGNATURE', 'Webhook signature is invalid');
      }
      if (error.code === 'WEBHOOK_REJECTED' || error.code === 'VALIDATION_FAILED') {
        return errorResponse(400, 'WEBHOOK_REJECTED', 'Webhook request was rejected');
      }
      if (error.code === 'SERVICE_UNAVAILABLE') {
        return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment webhook service is temporarily unavailable');
      }
      return errorResponse(409, error.code, 'Webhook event requires reconciliation');
    }
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Payment webhook service is temporarily unavailable');
  }
}
