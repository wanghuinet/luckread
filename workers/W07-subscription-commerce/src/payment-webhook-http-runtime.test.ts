import { describe, expect, it, vi } from 'vitest';
import { handleHyperswitchWebhookRequest } from './payment-webhook-http-runtime.js';
import {
  PaymentPersistenceError,
  type WebhookReceiptResult,
  type ReceiveHyperswitchWebhookInput,
} from './payment-contracts.js';
import {
  syncRenewalCycleOutcomeForPayment,
  type RenewalOutcomeSyncResult,
} from './subscription-renewal-outcome.js';
import {
  fulfillPaidMembershipOrder,
  type PaidMembershipPurchaseFulfillmentResult,
} from './paid-membership-order-fulfillment.js';
import type { BillingDocumentDto } from './billing-contracts.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import type { CouponReservation } from './coupon-reservations-postgres.js';
import { createW03ContentWorker } from '../../W03-content/src/index.js';
import { enforceCurrentSingleArticleRightsForAccess } from './single-article-rights-access.js';
import { verifyHyperswitchWebhookSignature } from './hyperswitch-webhook-signature.js';

const SECRET = 'hyperswitch-webhook-test-secret';
const MERCHANT = 'merchant_test';
const CORRELATION_ID = 'corr_test_001';
const BODY = JSON.stringify({
  event_id: 'evt_test_001',
  merchant_id: 'merchant_test',
  event_type: 'mandate_active',
  content: {
    type: 'mandate_details',
    object: { mandate_id: 'provider_mandate_001', payment_method_id: 'pm_test_001', status: 'active' },
  },
});

const receipt = (
  outcome: WebhookReceiptResult['outcome'] = 'APPLIED',
): WebhookReceiptResult => ({
  outcome,
  eventId: 'evt_test_001',
  receiptId: 'evtrow_test_001',
  state: outcome === 'APPLIED' || outcome === 'DUPLICATE' ? 'APPLIED' : 'RECONCILIATION_REQUIRED',
  payloadSha256: 'a'.repeat(64),
  ...(outcome === 'PAYLOAD_CONFLICT' ? { conflictId: 'evtconf_test_001' } : {}),
});

type OutcomeEnv = Parameters<typeof syncRenewalCycleOutcomeForPayment>[0];
type FulfillmentEnv = Parameters<typeof fulfillPaidMembershipOrder>[0];

function eventContentType(input: ReceiveHyperswitchWebhookInput): string | null {
  try {
    const envelope: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.rawBody));
    if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return null;
    const row = envelope as Record<string, unknown>;
    const content = typeof row.content === 'object' && row.content !== null && !Array.isArray(row.content)
      ? row.content as Record<string, unknown>
      : null;
    const value = row.content_type ?? content?.type;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function fixture(options: {
  result?: WebhookReceiptResult;
  error?: Error;
  syncResult?: RenewalOutcomeSyncResult;
  pendingRecoveryResult?: Readonly<{ scanned: number; applied: number; reconciliationRequired: number; pendingRetry: number }>;
  purchaseFulfillmentResult?: PaidMembershipPurchaseFulfillmentResult;
  poolAvailable?: boolean;
  nativeRefundResult?: WebhookReceiptResult;
  nativePaymentResult?: WebhookReceiptResult;
  nativeMandateResult?: WebhookReceiptResult;
  nativeDisputeResult?: WebhookReceiptResult;
} = {}) {
  const syncCalls: Array<{ env: OutcomeEnv; paymentId: string; merchantId: string }> = [];
  const pendingRecoveryCalls: Array<{ env: OutcomeEnv; options?: Readonly<{ limit?: number }> }> = [];
  const purchaseFulfillmentCalls: Array<{ env: FulfillmentEnv; paymentId: string; merchantId: string }> = [];
  const postgresCalls: Array<{ pool: unknown; input: ReceiveHyperswitchWebhookInput }> = [];
  const postgresPaymentCalls: Array<{ pool: unknown; input: ReceiveHyperswitchWebhookInput }> = [];
  const postgresMandateCalls: Array<{ pool: unknown; input: ReceiveHyperswitchWebhookInput }> = [];
  const postgresDisputeCalls: Array<{ pool: unknown; input: ReceiveHyperswitchWebhookInput }> = [];
  const postgresReceiptCalls: Array<{ pool: unknown; paymentId: string; merchantId: string }> = [];
  const postgresPool = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
      return { rows: [] as Row[], rowCount: 0 };
    },
  } as unknown as W07WebhookPostgresPool;
  const membershipPostgresPool = {
    marker: 'neon-membership-pool',
    async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
      return { rows: [] as Row[], rowCount: 0 };
    },
  } as unknown as W07WebhookPostgresPool;
  const nativeUpgradeExpiryCalls: Array<{ financePool: unknown; membershipPool: unknown; paymentId: string; merchantId: string }> = [];
  const foundingCommitCalls: Array<{ membershipPool: unknown; financePool: unknown; paymentId: string; merchantId: string; eventId: string }> = [];
  const foundingReleaseCalls: Array<{ membershipPool: unknown; financePool: unknown; paymentId: string; merchantId: string }> = [];
  const foundingSagaOrder: string[] = [];

  const syncRenewalOutcome = async (
    env: OutcomeEnv,
    paymentId: string,
    merchantId: string,
  ): Promise<RenewalOutcomeSyncResult> => {
    syncCalls.push({ env, paymentId, merchantId });
    return options.syncResult ?? { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' };
  };
  const syncPendingOutcomes = async (
    env: OutcomeEnv,
    recoveryOptions?: Readonly<{ limit?: number }>,
  ) => {
    pendingRecoveryCalls.push({ env, options: recoveryOptions });
    return options.pendingRecoveryResult ?? { scanned: 0, applied: 0, reconciliationRequired: 0, pendingRetry: 0 };
  };
  const fulfillPaidOrder = async (
    env: FulfillmentEnv,
    paymentId: string,
    merchantId: string,
  ): Promise<PaidMembershipPurchaseFulfillmentResult> => {
    foundingSagaOrder.push('fulfill');
    purchaseFulfillmentCalls.push({ env, paymentId, merchantId });
    return options.purchaseFulfillmentResult ?? { outcome: 'NOT_APPLICABLE', fulfilledCount: 0 };
  };

  const env = {
    W07_DATABASE_DRIVER: 'neon',
    W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
    HYPERSWITCH_WEBHOOK_SECRET: SECRET,
    HYPERSWITCH_MERCHANT_ID: MERCHANT,
  };
  const getWebhookPostgresPool = vi.fn(() =>
    options.poolAvailable === false ? undefined : postgresPool,
  );
  const dependencies = {
    getWebhookPostgresPool,
    getMembershipPostgresPool: () => membershipPostgresPool,
    reconcileRefundSourceGrants: vi.fn(async () => ({ outcome: 'APPLIED' as const, grantCount: 1 })),
    reconcileGiftRefund: vi.fn(async () => ({ outcome: 'NOT_GIFT' as const, grantRevoked: false })),
    reconcileDisputeSourceGrants: vi.fn(async () => ({ outcome: 'APPLIED' as const, grantCount: 1 })),
    receiveRefundWebhookPostgres: async (
      pool: W07WebhookPostgresPool,
      input: ReceiveHyperswitchWebhookInput,
    ) => {
      if (eventContentType(input) !== 'refund_details') return null;
      postgresCalls.push({ pool, input });
      if (options.error) throw options.error;
      return options.nativeRefundResult ?? options.result ?? receipt();
    },
    receivePaymentWebhookPostgres: async (
      pool: W07WebhookPostgresPool,
      input: ReceiveHyperswitchWebhookInput,
    ) => {
      if (eventContentType(input) !== 'payment_details') return null;
      postgresPaymentCalls.push({ pool, input });
      if (options.error) throw options.error;
      return options.nativePaymentResult ?? options.result ?? receipt();
    },
    receiveMandateWebhookPostgres: async (
      pool: W07WebhookPostgresPool,
      input: ReceiveHyperswitchWebhookInput,
    ) => {
      if (eventContentType(input) !== 'mandate_details') return null;
      postgresMandateCalls.push({ pool, input });
      if (options.error) throw options.error;
      return options.nativeMandateResult ?? options.result ?? receipt();
    },
    receiveDisputeWebhookPostgres: async (
      pool: W07WebhookPostgresPool,
      input: ReceiveHyperswitchWebhookInput,
    ) => {
      if (eventContentType(input) !== 'dispute_details') return null;
      postgresDisputeCalls.push({ pool, input });
      if (options.error) throw options.error;
      return options.nativeDisputeResult ?? options.result ?? receipt('RECONCILIATION_REQUIRED');
    },
    issueReceiptPostgres: async (
      pool: W07WebhookPostgresPool,
      paymentId: string,
      merchantId: string,
    ) => {
      postgresReceiptCalls.push({ pool, paymentId, merchantId });
      return {} as BillingDocumentDto;
    },
    syncRenewalOutcome,
    syncPendingOutcomes,
    fulfillPaidOrder,
    commitFoundingReservation: async (
      membershipPool: W07WebhookPostgresPool,
      financePool: W07WebhookPostgresPool,
      paymentId: string,
      merchantId: string,
      eventId: string,
    ) => {
      foundingSagaOrder.push('commit');
      foundingCommitCalls.push({ membershipPool, financePool, paymentId, merchantId, eventId });
      return null;
    },
    releaseFoundingReservation: async (
      membershipPool: W07WebhookPostgresPool,
      financePool: W07WebhookPostgresPool,
      paymentId: string,
      merchantId: string,
    ) => {
      foundingReleaseCalls.push({ membershipPool, financePool, paymentId, merchantId });
      return null;
    },
    expirePendingPlanUpgradePostgres: async (
      financePool: W07WebhookPostgresPool,
      membershipPool: W07WebhookPostgresPool,
      paymentId: string,
      merchantId: string,
    ) => {
      nativeUpgradeExpiryCalls.push({ financePool, membershipPool, paymentId, merchantId });
    },
  };
  return {
    env,
    dependencies,
    postgresPool,
    membershipPostgresPool,
    syncCalls,
    pendingRecoveryCalls,
    purchaseFulfillmentCalls,
    postgresCalls,
    postgresPaymentCalls,
    postgresMandateCalls,
    postgresDisputeCalls,
    postgresReceiptCalls,
    nativeUpgradeExpiryCalls,
    foundingCommitCalls,
    foundingReleaseCalls,
    foundingSagaOrder,
  };
}

function request(options: {
  pathname?: string;
  method?: string;
  body?: BodyInit | null;
  signature?: string;
  caller?: string;
  version?: string;
  correlation?: string;
  contentLength?: string;
} = {}): Request {
  const headers = new Headers({
    'X-LuckRead-Caller': options.caller ?? 'W01',
    'X-LuckRead-Transport-Version': options.version ?? '1.0',
    'X-LuckRead-Correlation-Id': options.correlation ?? CORRELATION_ID,
    'content-type': 'application/json',
  });
  if (options.signature !== undefined) headers.set('X-Webhook-Signature-512', options.signature);
  if (options.contentLength !== undefined) headers.set('content-length', options.contentLength);
  return new Request(
    `https://luckread-w07.internal${options.pathname ?? '/internal/webhooks/hyperswitch'}`,
    {
      method: options.method ?? 'POST',
      headers,
      ...(options.body !== undefined ? { body: options.body } : { body: BODY }),
    },
  );
}

function paymentEvent(
  paymentId: string,
  eventType = 'payment_succeeded',
  nested = false,
) {
  return JSON.stringify({
    event_id: 'evt_' + paymentId,
    event_type: eventType,
    merchant_id: MERCHANT,
    ...(nested
      ? { content: { type: 'payment_details', object: { payment_id: paymentId, merchant_id: MERCHANT, status: 'succeeded', amount: 300, currency: 'USD' } } }
      : { content_type: 'payment_details', resource: { payment_id: paymentId } }),
  });
}

describe('W07 Hyperswitch webhook HTTP receiver', () => {
  it('runs a signed single-article payment through W07 grant fulfillment and W03 body/media access', async () => {
    const paymentId = 'pay_' + 'q'.repeat(26)
    const orderId = 'ord_' + 'r'.repeat(24)
    const lineId = 'oli_' + 's'.repeat(24)
    const offerId = 'aof_' + 'a'.repeat(64)
    const contentId = 'article_paid_01'
    const creatorId = 'creator_paid_01'
    const buyerId = 'reader_paid_01'
    const confirmedAt = '2026-12-05T08:00:00.000Z'
    const bodyRef = 'https://img.luckread.com/private/article-paid-body.json'
    const mediaUrl = 'https://img.luckread.com/private/article-paid-media.png'
    const snapshot = {
      offerId, offerVersion: 1, contentId, contentVersion: '7',
      creatorId, sellerRole: 'CREATOR', sellerId: creatorId,
      entitlementKey: 'content.purchase', sourceType: 'SINGLE_CONTENT_PURCHASE',
      priceMinor: 499, currency: 'USD', territoryCodes: ['US'],
      rightsDecisionId: 'rights_decision_paid_01', rightsDecisionVersion: 4,
      priceDecisionRef: null,
      luckreadMarketAdmission: {
        marketCode: 'US-CA', productType: 'PAID_ARTICLE',
        buyerMarketResolution: {
          marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION',
          evidenceStatus: 'SERVER_RESOLVED', resolvedAt: confirmedAt,
        },
      },
    }
    const paymentRow = {
      payment_id: paymentId, order_id: orderId, customer_id: buyerId,
      provider: 'hyperswitch', merchant_id: MERCHANT, payment_status: 'succeeded',
      amount_minor: 499, payment_currency: 'USD', order_status: 'CONFIRMED',
      order_currency: 'USD', total_minor: 499, confirmed_at: confirmedAt,
    }
    const lineRow = {
      order_line_id: lineId, item_type: 'SINGLE_ARTICLE', item_ref: offerId,
      item_version: '1', quantity: 1, unit_amount_minor: 499,
      line_total_minor: 499, item_snapshot_json: JSON.stringify(snapshot),
    }
    const financePool = {
      async query<T>(sql: string) {
        if (sql.includes('FROM payments AS p')) return { rows: [paymentRow] as T[] }
        if (sql.includes('FROM order_lines')) return { rows: [lineRow] as T[] }
        return { rows: [] as T[] }
      },
    } as unknown as W07WebhookPostgresPool
    const createdGrants: Array<Record<string, unknown>> = []
    const grantRow = (grant: Record<string, unknown>) => ({
      grant_id: grant.grantId,
      subject_id: grant.subjectId,
      beneficiary_id: grant.beneficiaryId,
      owner_type: grant.ownerType,
      owner_id: grant.ownerId,
      source_type: grant.sourceType,
      source_id: grant.sourceId,
      plan_id: grant.planId,
      offer_id: grant.offerId,
      source_version: grant.sourceVersion,
      entitlement_key: grant.entitlementKey,
      resource_scope_type: grant.resourceScopeType,
      resource_scope_id: grant.resourceScopeId,
      effective_at: grant.effectiveAt,
      expires_at: grant.expiresAt,
      status: grant.status,
      grant_reason: grant.grantReason,
      revoke_reason: grant.revokeReason,
      version: grant.version ?? 1,
      idempotency_key: grant.idempotencyKey,
      correlation_id: grant.correlationId,
      granted_by_actor_id: grant.grantedByActorId,
      w06_audit_event_id: grant.w06AuditEventId,
      created_at: confirmedAt,
      updated_at: confirmedAt,
    })
    const membershipPool = {
      async query<T>(sql: string) {
        if (sql.includes('FROM membership_entitlement_grants')) {
          return {
            rows: createdGrants
              .filter(grant => grant.status === 'ACTIVE')
              .map(grant => ({
                grant_id: grant.grantId,
                source_id: grant.sourceId,
                version: grant.version ?? 1,
                status: grant.status,
                owner_id: grant.ownerId,
                source_type: grant.sourceType,
              })) as T[],
          }
        }
        return { rows: [] as T[] }
      },
      async connect() {
        return {
          async query<T>(sql: string, values: unknown[] = []) {
            if (sql.startsWith('SELECT ') && sql.includes('FROM membership_entitlement_grants WHERE grant_id=$1 FOR UPDATE')) {
              const grant = createdGrants.find(item => item.grantId === values[0])
              return { rows: grant ? [grantRow(grant) as T] : [] }
            }
            if (sql.startsWith('SELECT request_fingerprint FROM membership_entitlement_grant_events')) {
              return { rows: [] as T[] }
            }
            if (sql.startsWith('UPDATE membership_entitlement_grants SET status=')) {
              const grant = createdGrants.find(item => item.grantId === values[3])
              if (!grant || grant.version !== values[4]) return { rows: [] as T[] }
              grant.status = String(values[0])
              grant.revokeReason = values[1]
              grant.version = Number(grant.version ?? 1) + 1
              return { rows: [grantRow(grant) as T] }
            }
            return { rows: [] as T[] }
          },
          release() {},
        }
      },
    } as unknown as W07WebhookPostgresPool
    let w06RightsApproved = true
    const w06 = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const forwarded = input instanceof Request ? input : new Request(input, init)
        const body = await forwarded.json() as Record<string, unknown>
        return Response.json({ data: {
          verified: w06RightsApproved,
          decisionId: 'rights_decision_paid_01',
          requestVersion: 4,
          workRef: contentId,
          contentVersion: 7,
          licensorRef: creatorId,
          useCase: 'SINGLE_ARTICLE_SALE',
          territoryCode: body.territoryCode,
        } })
      },
    }

    let signedEventDeliveries = 0
    let createGrantCalls = 0
    const f = fixture({ result: receipt('APPLIED'), syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' } })
    f.dependencies.receivePaymentWebhookPostgres = async (pool, input) => {
      f.postgresPaymentCalls.push({ pool, input })
      const valid = await verifyHyperswitchWebhookSignature(input.rawBody, input.signatureHeader, SECRET)
      if (!valid) throw new PaymentPersistenceError('INVALID_SIGNATURE', 401)
      signedEventDeliveries += 1
      return {
        ...receipt(signedEventDeliveries === 1 ? 'APPLIED' : 'DUPLICATE'),
        eventId: 'evt_single_article_paid_01',
      }
    }
    f.dependencies.fulfillPaidOrder = async (webhookEnv, webhookPaymentId, merchantId) => {
      f.foundingSagaOrder.push('fulfill')
      f.purchaseFulfillmentCalls.push({ env: webhookEnv, paymentId: webhookPaymentId, merchantId })
      return fulfillPaidMembershipOrder(webhookEnv, webhookPaymentId, merchantId, {
        getFinancePostgresPool: () => financePool,
        getMembershipPostgresPool: () => membershipPool,
        createGrant: async (_pool, grant) => {
          createGrantCalls += 1
          const existing = createdGrants.find(item => item.idempotencyKey === grant.idempotencyKey)
          if (existing) return existing as never
          const persisted = { ...grant, version: 1 }
          createdGrants.push(persisted)
          return persisted as never
        },
      })
    }

    const rawBody = JSON.stringify({
      event_id: 'evt_single_article_paid_01',
      merchant_id: MERCHANT,
      event_type: 'payment_succeeded',
      content: {
        type: 'payment_details',
        object: {
          payment_id: paymentId, merchant_id: MERCHANT,
          status: 'succeeded', amount: 499, currency: 'USD',
        },
      },
    })
    const key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'],
    )
    const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody))
    const signature = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const webhookResponse = await handleHyperswitchWebhookRequest(
      request({ body: rawBody, signature }),
      { ...f.env, W06_GOVERNANCE: w06 },
      f.dependencies,
    )
    expect(webhookResponse?.status).toBe(200)
    expect(f.postgresPaymentCalls).toHaveLength(1)
    expect(f.purchaseFulfillmentCalls).toHaveLength(1)
    expect(createdGrants).toHaveLength(1)
    expect(createdGrants[0]).toMatchObject({
      subjectId: buyerId, beneficiaryId: buyerId, ownerId: creatorId,
      sourceType: 'SINGLE_CONTENT_PURCHASE',
      sourceId: `commerce-order:${orderId}:line:${lineId}`,
      entitlementKey: 'content.purchase',
      resourceScopeType: 'CONTENT', resourceScopeId: contentId,
      status: 'ACTIVE', effectiveAt: confirmedAt, expiresAt: null,
    })

    // Provider redelivery of the same signed event must converge on the same exact grant.
    const duplicateWebhookResponse = await handleHyperswitchWebhookRequest(
      request({ body: rawBody, signature }),
      { ...f.env, W06_GOVERNANCE: w06 },
      f.dependencies,
    )
    expect(duplicateWebhookResponse?.status).toBe(200)
    await expect(duplicateWebhookResponse?.json()).resolves.toMatchObject({
      data: { outcome: 'DUPLICATE' },
    })
    expect(f.postgresPaymentCalls).toHaveLength(2)
    expect(f.purchaseFulfillmentCalls).toHaveLength(2)
    expect(createGrantCalls).toBe(2)
    expect(createdGrants).toHaveLength(1)
    expect(createdGrants[0]?.idempotencyKey).toBe(`single-article-payment:${orderId}:${lineId}`)

    const w03Worker = createW03ContentWorker({
      contentDetailReadStoreProvider: () => ({
        async getContent() {
          return {
            id: contentId, content_type: 'article', owner_user_id: 'creator_owner',
            creator_id: creatorId, ip_id: null, state: 'PUBLISHED', scheduled_at: null,
            access_mode: 'MEMBERS_ONLY', version: 1, revision: 1,
            slug: 'paid-article', title: 'Paid article', body_ref: bodyRef,
            media_refs_json: JSON.stringify([mediaUrl]), cover_ref: mediaUrl,
            etag: 'W/"1"', created_at: confirmedAt, updated_at: confirmedAt,
          }
        },
      } as never),
      publishedMediaReferenceReadStore: {
        async listPublishedMediaReferences() {
          return [{
            id: contentId, owner_user_id: 'creator_owner', creator_id: creatorId,
            content_type: 'article' as const, access_mode: 'MEMBERS_ONLY' as const,
          }]
        },
      } as never,
    })
    let rightsDecisionCalls = 0
    const w07Binding = {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const forwarded = input instanceof Request ? input : new Request(input, init)
        const body = await forwarded.json() as Record<string, unknown>
        if (body.entitlementKey === 'creator.membership') {
          return Response.json({ data: { allowed: false, reason: 'GRANT_REQUIRED' }, requestId: 'req-membership-denied' })
        }
        if (body.entitlementKey !== 'content.purchase') {
          return Response.json({ data: { allowed: false, reason: 'GRANT_REQUIRED' }, requestId: 'req-unsupported' })
        }
        rightsDecisionCalls += 1
        const allowed = await enforceCurrentSingleArticleRightsForAccess({
          membershipPool,
          financePool,
          w06,
          beneficiaryId: forwarded.headers.get('X-LuckRead-Principal-User-Id') ?? '',
          contentId: String(body.resourceScopeId ?? ''),
          creatorId: String(body.resourceOwnerId ?? ''),
          buyerMarketCode: forwarded.headers.get('X-LuckRead-Resolved-Buyer-Market') ?? '',
          correlationId: forwarded.headers.get('X-LuckRead-Correlation-Id') ?? '',
          requestId: 'req_w03_article_purchase_access',
          now: '2026-12-05T08:01:00.000Z',
        })
        return Response.json({
          data: { allowed, reason: allowed ? 'GRANT_ACTIVE' : 'GRANT_REQUIRED' },
          requestId: 'req-w07-article-purchase',
        })
      },
    }
    const allowLimiter = { limit: async () => ({ success: true }) }
    const w03Env = {
      W07_SUBSCRIPTION: w07Binding,
      CONTENT_ORIGIN_GLOBAL_LIMITER: allowLimiter,
      CONTENT_PUBLIC_READ_LIMITER: allowLimiter,
      CONTENT_MUTATION_LIMITER: allowLimiter,
    } as never
    const headers = {
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Correlation-Id': 'corr_single_article_e2e',
      'X-LuckRead-Principal-User-Id': buyerId,
      'X-LuckRead-Principal-Layer': 'L2',
      'X-LuckRead-Resolved-Buyer-Market': 'US-CA',
    }
    const detailResponse = await w03Worker.fetch(
      new Request(`https://luckread-w03.internal/internal/content/contents/${contentId}`, { headers }),
      w03Env,
    )
    expect(detailResponse.status).toBe(200)
    await expect(detailResponse.json()).resolves.toMatchObject({
      id: contentId, accessGranted: true,
      bodyRef, mediaRefs: [mediaUrl], coverRef: mediaUrl,
    })

    const mediaResponse = await w03Worker.fetch(
      new Request(
        'https://luckread-w03.internal/internal/content/public-media-reference?url=' + encodeURIComponent(mediaUrl),
        { headers },
      ),
      w03Env,
    )
    expect(mediaResponse.status).toBe(200)
    await expect(mediaResponse.json()).resolves.toMatchObject({
      data: { isPublic: false, isMemberContent: true, allowed: true },
    })
    expect(rightsDecisionCalls).toBe(2)

    // A previously ACTIVE purchase grant must not outlive a current W06 rights revocation.
    w06RightsApproved = false
    const revokedDetailResponse = await w03Worker.fetch(
      new Request(`https://luckread-w03.internal/internal/content/contents/${contentId}`, { headers }),
      w03Env,
    )
    expect(revokedDetailResponse.status).toBe(200)
    await expect(revokedDetailResponse.json()).resolves.toMatchObject({
      id: contentId,
      accessGranted: false,
      bodyRef: '',
      mediaRefs: [],
      coverRef: null,
    })

    const revokedMediaResponse = await w03Worker.fetch(
      new Request(
        'https://luckread-w03.internal/internal/content/public-media-reference?url=' + encodeURIComponent(mediaUrl),
        { headers },
      ),
      w03Env,
    )
    expect(revokedMediaResponse.status).toBe(200)
    await expect(revokedMediaResponse.json()).resolves.toMatchObject({
      data: { isPublic: false, isMemberContent: true, allowed: false },
    })
    expect(rightsDecisionCalls).toBe(4)
  })

  it('does not claim unrelated routes or accept calls outside the W01 service binding', async () => {
    const f = fixture();
    await expect(
      handleHyperswitchWebhookRequest(request({ pathname: '/memberships/subscriptions' }), f.env, f.dependencies),
    ).resolves.toBeNull();
    const denied = await handleHyperswitchWebhookRequest(
      request({ caller: 'internet-client' }),
      f.env,
      f.dependencies,
    );
    expect(denied?.status).toBe(403);
    expect(f.dependencies.getWebhookPostgresPool).not.toHaveBeenCalled();
  });

  it('passes the exact bounded raw bytes and provider signature to the native Neon mandate store', async () => {
    const f = fixture();
    const signature = 'b'.repeat(128);
    const rawBody = JSON.stringify({
      event_id: 'evt_mandate_raw',
      merchant_id: MERCHANT,
      content: {
        type: 'mandate_details',
        object: { mandate_id: 'provider_mandate_001', payment_method_id: 'pm_test_001', status: 'active' },
      },
    });
    const response = await handleHyperswitchWebhookRequest(
      request({ body: rawBody, signature }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(f.dependencies.getWebhookPostgresPool).toHaveBeenCalledOnce();
    expect(f.postgresMandateCalls).toHaveLength(1);
    const input = f.postgresMandateCalls[0]!.input;
    expect(new TextDecoder().decode(input.rawBody)).toBe(rawBody);
    expect(input.signatureHeader).toBe(signature);
    expect(input.webhookSecret).toBe(SECRET);
    expect(input.expectedMerchantId).toBe(MERCHANT);
    expect(f.postgresMandateCalls[0]!.pool).toBe(f.postgresPool);
  });

  it('persists signed dispute events as reconciliation work without payment or entitlement side effects', async () => {
    const f = fixture({ nativeDisputeResult: receipt('RECONCILIATION_REQUIRED') });
    const paymentId = 'pay_' + 'e'.repeat(26);
    const body = JSON.stringify({
      event_id: 'evt_dispute_http_test',
      event_type: 'dispute_opened',
      merchant_id: MERCHANT,
      content: { type: 'dispute_details', object: { payment_id: paymentId, dispute_id: 'dp_test' } },
    });
    const response = await handleHyperswitchWebhookRequest(
      request({ body, signature: 'signed-provider-event' }), f.env, f.dependencies,
    );
    expect(response?.status).toBe(202);
    expect(f.postgresDisputeCalls).toHaveLength(1);
    expect(f.postgresDisputeCalls[0]?.pool).toBe(f.postgresPool);
    expect(f.postgresPaymentCalls).toHaveLength(0);
    expect(f.syncCalls).toHaveLength(0);
    expect(f.purchaseFulfillmentCalls).toHaveLength(0);
    expect(f.foundingCommitCalls).toHaveLength(0);
    expect(f.foundingReleaseCalls).toHaveLength(0);
    expect(await response?.json()).toMatchObject({
      data: { outcome: 'RECONCILIATION_REQUIRED', state: 'RECONCILIATION_REQUIRED' },
    });
  });

  it('synchronizes signed renewal payments using independent finance and membership Neon pools', async () => {
    const f = fixture({
      result: receipt('APPLIED'),
      syncResult: {
        cycleId: 'rcy_' + 'a'.repeat(26),
        subscriptionId: 'sub_test',
        outcome: 'RECONCILIATION_REQUIRED',
        reasonCode: 'SUBSCRIPTION_PERIOD_CAS_MISMATCH',
      },
    });
    const paymentId = 'pay_' + 'b'.repeat(26);
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent(paymentId, 'payment_succeeded', true), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(202);
    expect(f.postgresPaymentCalls).toHaveLength(1);
    expect(f.postgresPaymentCalls[0]?.pool).toBe(f.postgresPool);
    expect(f.syncCalls).toMatchObject([{
      env: {
        W07_DATABASE_DRIVER: 'neon',
        W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
      },
      paymentId,
      merchantId: MERCHANT,
    }]);
    expect(f.nativeUpgradeExpiryCalls).toMatchObject([{
      financePool: f.postgresPool,
      membershipPool: f.membershipPostgresPool,
      paymentId,
      merchantId: MERCHANT,
    }]);
    expect(await response?.json()).toMatchObject({
      data: {
        outcome: 'APPLIED',
        subscriptionSync: 'RECONCILIATION_REQUIRED',
        subscriptionSyncReason: 'SUBSCRIPTION_PERIOD_CAS_MISMATCH',
        subscriptionId: 'sub_test',
      },
    });
  });

  it('issues a receipt and fulfills an initial creator membership only after a durable signed payment success', async () => {
    const f = fixture({
      result: receipt('APPLIED'),
      syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' },
      purchaseFulfillmentResult: { outcome: 'APPLIED', fulfilledCount: 1 },
    });
    const paymentId = 'pay_' + 'c'.repeat(26);
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent(paymentId), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(f.postgresReceiptCalls).toMatchObject([{ pool: f.postgresPool, paymentId, merchantId: MERCHANT }]);
    expect(f.foundingSagaOrder).toEqual(['commit', 'fulfill']);
    expect(f.purchaseFulfillmentCalls).toMatchObject([{
      env: {
        W07_DATABASE_DRIVER: 'neon',
        W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
      },
      paymentId,
      merchantId: MERCHANT,
    }]);
    expect(f.nativeUpgradeExpiryCalls).toMatchObject([{
      financePool: f.postgresPool,
      membershipPool: f.membershipPostgresPool,
      paymentId,
      merchantId: MERCHANT,
    }]);
    expect(await response?.json()).toMatchObject({
      data: {
        subscriptionSync: 'NO_RENEWAL_CYCLE',
        membershipPurchaseFulfillment: { outcome: 'APPLIED', fulfilledCount: 1 },
      },
    });
  });

  it('releases a founding hold only after a signed terminal unpaid payment outcome', async () => {
    const f = fixture({ result: receipt('APPLIED') });
    const paymentId = 'pay_' + 'd'.repeat(26);
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent(paymentId, 'payment_failed'), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(f.foundingReleaseCalls).toEqual([{
      membershipPool: f.membershipPostgresPool,
      financePool: f.postgresPool,
      paymentId,
      merchantId: MERCHANT,
    }]);
    expect(f.foundingCommitCalls).toHaveLength(0);
    expect(f.purchaseFulfillmentCalls).toHaveLength(0);
  });

  it('retries a duplicate signed success by reusing the same Neon persistence and idempotent fulfillment', async () => {
    const f = fixture({
      result: receipt('DUPLICATE'),
      syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' },
      purchaseFulfillmentResult: { outcome: 'ALREADY_APPLIED', fulfilledCount: 1 },
    });
    const paymentId = 'pay_' + 'd'.repeat(26);
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent(paymentId), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(f.postgresReceiptCalls).toMatchObject([{ pool: f.postgresPool, paymentId, merchantId: MERCHANT }]);
    expect(f.purchaseFulfillmentCalls).toHaveLength(1);
    expect(await response?.json()).toMatchObject({
      data: {
        outcome: 'DUPLICATE',
        subscriptionSync: 'NO_RENEWAL_CYCLE',
        membershipPurchaseFulfillment: { outcome: 'ALREADY_APPLIED', fulfilledCount: 1 },
      },
    });
  });

  it('does not fulfill failed payments and does not run pending recovery without an applied renewal', async () => {
    const f = fixture({
      result: receipt('APPLIED'),
      syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' },
    });
    const failed = await handleHyperswitchWebhookRequest(
      request({
        body: paymentEvent('pay_' + 'e'.repeat(26), 'payment_failed'),
        signature: 'signed-provider-event',
      }),
      f.env,
      f.dependencies,
    );
    expect(failed?.status).toBe(200);
    expect(f.purchaseFulfillmentCalls).toHaveLength(0);
    expect(f.postgresReceiptCalls).toHaveLength(0);
    expect(f.pendingRecoveryCalls).toHaveLength(0);
  });

  it('runs bounded pending renewal recovery after successful cycle synchronization', async () => {
    const f = fixture({
      result: receipt('APPLIED'),
      syncResult: { cycleId: 'rcy_' + 'f'.repeat(26), outcome: 'APPLIED', subscriptionId: 'sub_test' },
      pendingRecoveryResult: { scanned: 10, applied: 8, reconciliationRequired: 1, pendingRetry: 1 },
    });
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent('pay_' + 'f'.repeat(26), 'payment_succeeded'), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(202);
    expect(f.pendingRecoveryCalls).toMatchObject([{
      env: {
        W07_DATABASE_DRIVER: 'neon',
        W07_MEMBERSHIP_DATABASE_DRIVER: 'neon',
      },
      options: { limit: 10 },
    }]);
  });

  it('uses the native PostgreSQL stores for refund and mandate lifecycle events', async () => {
    const mandate = fixture();
    const mandateResponse = await handleHyperswitchWebhookRequest(
      request(),
      mandate.env,
      mandate.dependencies,
    );
    expect(mandateResponse?.status).toBe(200);
    expect(mandate.postgresMandateCalls).toHaveLength(1);
    expect(mandate.postgresPaymentCalls).toHaveLength(0);
    expect(mandate.postgresCalls).toHaveLength(0);

    const refund = fixture();
    const refundBody = JSON.stringify({
      event_id: 'evt_refund_native_01',
      event_type: 'refund_succeeded',
      merchant_id: MERCHANT,
      content: {
        type: 'refund_details',
        object: {
          refund_id: 'ref_' + 'r'.repeat(26),
          payment_id: 'pay_' + 'p'.repeat(26),
          amount: 300,
          currency: 'USD',
          status: 'succeeded',
          updated_at: '2026-11-18T12:00:01.000Z',
        },
      },
    });
    const refundResponse = await handleHyperswitchWebhookRequest(
      request({ body: refundBody, signature: 'signed-provider-event' }),
      refund.env,
      refund.dependencies,
    );
    expect(refundResponse?.status).toBe(200);
    expect(refund.postgresCalls).toHaveLength(1);
    expect(refund.postgresPaymentCalls).toHaveLength(0);
    expect(refund.postgresMandateCalls).toHaveLength(0);
    expect(refund.syncCalls).toHaveLength(0);
    // The admitted policy permanently consumes committed founding capacity.
    // Refund handling may reconcile only grants from its exact order and never releases this seat.
    expect(refund.foundingReleaseCalls).toHaveLength(0);
    expect(refund.foundingCommitCalls).toHaveLength(0);
  });

  it('returns 503 when refund or lost-dispute source Grant reconciliation remains unresolved', async () => {
    const refund = fixture();
    Object.assign(refund.dependencies, {
      reconcileRefundSourceGrants: vi.fn(async () => ({
        outcome: 'RECONCILIATION_REQUIRED' as const,
        grantCount: 0,
        reasonCode: 'REFUND_ORDER_LINE_NOT_UNIQUE',
      })),
    });
    const refundBody = JSON.stringify({
      event_id: 'evt_refund_grant_retry',
      event_type: 'refund_succeeded',
      merchant_id: MERCHANT,
      content: {
        type: 'refund_details',
        object: {
          refund_id: 'ref_' + 'x'.repeat(26),
          payment_id: 'pay_' + 'y'.repeat(26),
          amount: 300,
          currency: 'USD',
          status: 'succeeded',
          updated_at: '2026-11-18T12:00:01.000Z',
        },
      },
    });
    const refundResponse = await handleHyperswitchWebhookRequest(
      request({ body: refundBody, signature: 'signed-provider-event' }),
      refund.env,
      refund.dependencies,
    );
    expect(refundResponse?.status).toBe(503);
    expect(await refundResponse?.json()).toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    });

    const dispute = fixture({ nativeDisputeResult: receipt('APPLIED') });
    Object.assign(dispute.dependencies, {
      reconcileDisputeSourceGrants: vi.fn(async () => ({
        outcome: 'RECONCILIATION_REQUIRED' as const,
        grantCount: 0,
        reasonCode: 'DISPUTE_ORDER_LINE_NOT_UNIQUE',
      })),
    });
    const disputeBody = JSON.stringify({
      event_id: 'evt_dispute_grant_retry',
      event_type: 'dispute_lost',
      merchant_id: MERCHANT,
      content: {
        type: 'dispute_details',
        object: {
          payment_id: 'pay_' + 'z'.repeat(26),
          amount: 300,
          currency: 'USD',
          dispute_id: 'dp_retry',
        },
      },
    });
    const disputeResponse = await handleHyperswitchWebhookRequest(
      request({ body: disputeBody, signature: 'signed-provider-event' }),
      dispute.env,
      dispute.dependencies,
    );
    expect(disputeResponse?.status).toBe(503);
    expect(await disputeResponse?.json()).toMatchObject({
      error: { code: 'SERVICE_UNAVAILABLE' },
    });
  });

  it('rejects unknown provider event content and missing Neon pool without any D1 fallback', async () => {
    const unknown = fixture();
    const unknownResponse = await handleHyperswitchWebhookRequest(
      request({
        body: JSON.stringify({
          event_id: 'evt_unknown_001',
          merchant_id: MERCHANT,
          content: { type: 'unknown_details', object: {} },
        }),
        signature: 'signed-provider-event',
      }),
      unknown.env,
      unknown.dependencies,
    );
    expect(unknownResponse?.status).toBe(400);
    expect(unknown.postgresCalls).toHaveLength(0);
    expect(unknown.postgresMandateCalls).toHaveLength(0);
    expect(unknown.postgresPaymentCalls).toHaveLength(0);

    const unavailable = fixture({ poolAvailable: false });
    const unavailableResponse = await handleHyperswitchWebhookRequest(
      request(),
      unavailable.env,
      unavailable.dependencies,
    );
    expect(unavailableResponse?.status).toBe(503);
    expect(unavailable.postgresCalls).toHaveLength(0);
    expect(unavailable.postgresMandateCalls).toHaveLength(0);
    expect(unavailable.postgresPaymentCalls).toHaveLength(0);
  });

  it('rejects non-Neon selection and missing webhook configuration before database access', async () => {
    const wrongDriver = fixture();
    const wrongDriverResponse = await handleHyperswitchWebhookRequest(
      request(),
      { ...wrongDriver.env, W07_DATABASE_DRIVER: 'd1' },
      wrongDriver.dependencies,
    );
    expect(wrongDriverResponse?.status).toBe(503);
    expect(wrongDriver.dependencies.getWebhookPostgresPool).not.toHaveBeenCalled();

    const unconfigured = fixture();
    const configResponse = await handleHyperswitchWebhookRequest(
      request(),
      { ...unconfigured.env, HYPERSWITCH_WEBHOOK_SECRET: undefined },
      unconfigured.dependencies,
    );
    expect(configResponse?.status).toBe(503);
    expect(unconfigured.dependencies.getWebhookPostgresPool).not.toHaveBeenCalled();
  });

  it('returns 401 for an invalid provider signature without exposing secret material', async () => {
    const f = fixture({ error: new PaymentPersistenceError('INVALID_SIGNATURE', 401) });
    const response = await handleHyperswitchWebhookRequest(
      request({ signature: 'invalid' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(401);
    const body = await response!.text();
    expect(body).toContain('INVALID_SIGNATURE');
    expect(body).not.toContain(SECRET);
  });

  it('commits a founding seat only after a verified successful initial membership payment', async () => {
    const f = fixture({
      result: receipt('APPLIED'),
      syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' },
    });
    const paymentId = 'pay_' + 'h'.repeat(26);
    const response = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent(paymentId), signature: 'signed-provider-event' }),
      f.env,
      f.dependencies,
    );
    expect(response?.status).toBe(200);
    expect(f.purchaseFulfillmentCalls).toHaveLength(1);
    expect(f.foundingCommitCalls).toEqual([{
      membershipPool: f.membershipPostgresPool,
      financePool: f.postgresPool,
      paymentId,
      merchantId: MERCHANT,
      eventId: 'evt_test_001',
    }]);
  });

  it('returns 202 for durable reconciliation and 503 when post-commit fulfillment must retry', async () => {
    const reconciliation = fixture({ result: receipt('RECONCILIATION_REQUIRED') });
    const reconciliationResponse = await handleHyperswitchWebhookRequest(
      request(),
      reconciliation.env,
      reconciliation.dependencies,
    );
    expect(reconciliationResponse?.status).toBe(202);

    const retry = fixture({
      result: receipt('APPLIED'),
      syncResult: { cycleId: '', outcome: 'NO_RENEWAL_CYCLE' },
    });
    retry.dependencies.fulfillPaidOrder = async () => {
      throw new Error('temporary Neon membership write failure');
    };
    const retryResponse = await handleHyperswitchWebhookRequest(
      request({ body: paymentEvent('pay_' + 'g'.repeat(26)), signature: 'signed-provider-event' }),
      retry.env,
      retry.dependencies,
    );
    expect(retryResponse?.status).toBe(503);
    expect(await retryResponse?.json()).toMatchObject({ error: { code: 'SERVICE_UNAVAILABLE' } });
  });

  it('rejects declared and streamed request bodies over the 1 MiB cap before Neon access', async () => {
    const declared = fixture();
    const declaredResponse = await handleHyperswitchWebhookRequest(
      request({ contentLength: String(1024 * 1024 + 1) }),
      declared.env,
      declared.dependencies,
    );
    expect(declaredResponse?.status).toBe(413);
    expect(declared.dependencies.getWebhookPostgresPool).not.toHaveBeenCalled();

    const streamed = fixture();
    const streamedResponse = await handleHyperswitchWebhookRequest(
      request({ body: new Uint8Array(1024 * 1024 + 1) }),
      streamed.env,
      streamed.dependencies,
    );
    expect(streamedResponse?.status).toBe(413);
    expect(streamed.dependencies.getWebhookPostgresPool).not.toHaveBeenCalled();
  });

  it('redeems a coupon only after a signed payment success is durably accepted', async () => {
    const f = fixture({ result: receipt('APPLIED') });
    const paymentId = 'pay_' + 'j'.repeat(26);
    const reservation = { reservationId: 'cpr_' + 'a'.repeat(32), orderId: 'ord_' + 'b'.repeat(26) } as CouponReservation;
    const lookup = vi.fn(async () => reservation);
    const audit = vi.fn(async () => 'w06_evt_coupon_redeemed');
    const commit = vi.fn(async () => reservation);
    const release = vi.fn();
    Object.assign(f.dependencies, { getCouponReservation: lookup, writeCouponAudit: audit, commitCouponRedemption: commit, releaseCouponReservation: release });
    const response = await handleHyperswitchWebhookRequest(request({ body: paymentEvent(paymentId), signature: 'signed-provider-event' }), f.env, f.dependencies);
    expect(response?.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith(f.postgresPool, f.membershipPostgresPool, paymentId, MERCHANT, ['succeeded']);
    expect(audit).toHaveBeenCalledWith(f.env, reservation, 'REDEEMED');
    expect(commit).toHaveBeenCalledWith(f.membershipPostgresPool, expect.objectContaining({ reservationId: reservation.reservationId, orderId: reservation.orderId, actorId: 'W07_SYSTEM', w06AuditEventId: 'w06_evt_coupon_redeemed' }));
    expect(release).not.toHaveBeenCalled();
  });

  it('releases a coupon hold only for a signed terminal unpaid payment outcome', async () => {
    const f = fixture({ result: receipt('APPLIED') });
    const paymentId = 'pay_' + 'k'.repeat(26);
    const reservation = { reservationId: 'cpr_' + 'c'.repeat(32), orderId: 'ord_' + 'd'.repeat(26) } as CouponReservation;
    const lookup = vi.fn(async () => reservation);
    const audit = vi.fn(async () => 'w06_evt_coupon_released');
    const commit = vi.fn();
    const release = vi.fn(async () => reservation);
    Object.assign(f.dependencies, { getCouponReservation: lookup, writeCouponAudit: audit, commitCouponRedemption: commit, releaseCouponReservation: release });
    const response = await handleHyperswitchWebhookRequest(request({ body: paymentEvent(paymentId, 'payment_failed'), signature: 'signed-provider-event' }), f.env, f.dependencies);
    expect(response?.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith(f.postgresPool, f.membershipPostgresPool, paymentId, MERCHANT, ['failed', 'cancelled', 'expired']);
    expect(audit).toHaveBeenCalledWith(f.env, reservation, 'RELEASED');
    expect(release).toHaveBeenCalledWith(f.membershipPostgresPool, f.postgresPool, expect.objectContaining({ reservationId: reservation.reservationId, orderId: reservation.orderId, actorId: 'W07_SYSTEM', w06AuditEventId: 'w06_evt_coupon_released' }));
    expect(commit).not.toHaveBeenCalled();
  });

  it('records a successful refund as NO_RESTORE without changing redeemed coupon capacity', async () => {
    const f = fixture({ result: receipt('APPLIED') });
    const refundId = 'ref_' + 'm'.repeat(26);
    const paymentId = 'pay_' + 'n'.repeat(26);
    const reservation = { reservationId: 'cpr_' + 'e'.repeat(32), orderId: 'ord_' + 'f'.repeat(26) } as CouponReservation;
    const lookup = vi.fn(async () => reservation);
    const audit = vi.fn(async () => 'w06_evt_coupon_refund');
    const commit = vi.fn();
    const release = vi.fn();
    Object.assign(f.dependencies, {
      getCouponReservation: lookup,
      writeCouponAudit: audit,
      commitCouponRedemption: commit,
      releaseCouponReservation: release,
      resolveSucceededRefundPaymentId: vi.fn(async () => paymentId),
    });
    const body = JSON.stringify({
      event_id: 'evt_coupon_refund',
      event_type: 'refund_succeeded',
      merchant_id: MERCHANT,
      content: { type: 'refund_details', object: { refund_id: refundId, payment_id: paymentId, amount: 200, currency: 'USD', status: 'succeeded' } },
    });
    const response = await handleHyperswitchWebhookRequest(request({ body, signature: 'signed-provider-event' }), f.env, f.dependencies);
    expect(response?.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith(f.postgresPool, f.membershipPostgresPool, paymentId, MERCHANT, ['succeeded']);
    expect(audit).toHaveBeenCalledWith(f.env, reservation, 'REFUND_NO_RESTORE', refundId);
    expect(commit).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('records a lost dispute as NO_RESTORE without changing redeemed coupon capacity', async () => {
    const f = fixture({ nativeDisputeResult: receipt('APPLIED') });
    const paymentId = 'pay_' + 'q'.repeat(26);
    const reservation = { reservationId: 'cpr_' + 'g'.repeat(32), orderId: 'ord_' + 'h'.repeat(26) } as CouponReservation;
    const lookup = vi.fn(async () => reservation);
    const audit = vi.fn(async () => 'w06_evt_coupon_dispute');
    const commit = vi.fn();
    const release = vi.fn();
    Object.assign(f.dependencies, {
      getCouponReservation: lookup,
      writeCouponAudit: audit,
      commitCouponRedemption: commit,
      releaseCouponReservation: release,
    });
    const body = JSON.stringify({
      event_id: 'evt_coupon_dispute',
      event_type: 'dispute_lost',
      merchant_id: MERCHANT,
      content: { type: 'dispute_details', object: { payment_id: paymentId, amount: 200, currency: 'USD', dispute_id: 'dp_test' } },
    });
    const response = await handleHyperswitchWebhookRequest(request({ body, signature: 'signed-provider-event' }), f.env, f.dependencies);
    expect(response?.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith(f.postgresPool, f.membershipPostgresPool, paymentId, MERCHANT, ['succeeded', 'disputed'], { amountMinor: 200, currency: 'USD' });
    expect(audit).toHaveBeenCalledWith(f.env, reservation, 'DISPUTE_NO_RESTORE', paymentId);
    expect(commit).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });
});
