import {
  createCommerceOrder,
  OrderPersistenceError,
  type CreateOrderResult,
  type CommerceOrderData,
  type AuthoritativelyPricedOrder,
  type OrderCreatePersistenceStore,
} from './order-persistence.js';
import { SubscriptionRuntimeError } from './subscription-runtime.js';
import { validateCreateCommerceOrderRequest, validateOrderCreateIdempotencyKey } from './order-request-validation.js';
import { issueInvoiceForOrderPostgres } from './billing-document-postgres-persistence.js';
import { getCommerceOrderPostgres } from './order-read-postgres.js';
import {
  getW07OrderCreatePersistenceStore,
  getW07PaymentWebhookPostgresPool,
  type W07PaymentMethodReadRuntimeEnv,
} from './neon/payment-method-read-runtime.js';
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js';
import {
  attachFoundingReservationOrder,
  getFoundingReservationByIdempotency,
  releaseUnpaidFoundingReservation,
  reconcileExpiredFoundingReservations,
  reserveFoundingOfferCapacity,
} from './founding-offer-reservations-postgres.js';
import { getW07MembershipPostgresPool } from './neon/membership-database-runtime.js';
import { previewCouponReservation, reserveCouponCapacity, attachCouponReservationOrder, getCouponReservationByIdempotency, listExpiredCouponReservationsForReconciliation, expireUnattachedCouponReservation, releaseCouponReservationAfterFinanceTerminal, type CouponReservation } from './coupon-reservations-postgres.js';
import type { ActiveCreatorMarketAdmission } from './merchant-market-admission-postgres.js';
import type { ResolvedCommerceOrderItems } from './order-item-resolution.js';
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js';
import { createPendingMembershipGift, rotateMembershipGiftClaimToken } from './membership-gift-store-postgres.js';


type OrderRuntimeEnv = W07PaymentMethodReadRuntimeEnv & {
  MEMBERSHIP_GIFT_ENABLED?: string
  HYPERDRIVE_MEMBERSHIP_DB?: { connectionString?: string }
  W06_GOVERNANCE?: Fetcher
};

type CommerceOrderMarketAdmission = ActiveCreatorMarketAdmission & Readonly<{
  /** Membership market is a buyer-declared billing market, not proof of residence or tax status. */
  buyerMarketDeclaration?: Readonly<{
    marketCode: string;
    evidenceType: 'BUYER_DECLARATION';
    evidenceStatus: 'DECLARED_UNVERIFIED';
    resolvedAt: string;
  }>;
  /** Article market is resolved by W01 from trusted Cloudflare edge geolocation. */
  buyerMarketResolution?: Readonly<{
    marketCode: string;
    evidenceType: 'EDGE_GEOLOCATION';
    evidenceStatus: 'SERVER_RESOLVED';
    resolvedAt: string;
  }>;
  /** Exact immutable item snapshot whose rights and buyer territory were verified before pricing. */
  resolvedItems?: ResolvedCommerceOrderItems;
}>;

async function couponLifecycleAudit(
  env: OrderRuntimeEnv,
  request: Request,
  principalId: string,
  body: Readonly<Record<string, unknown>>,
  layerOverride?: string,
): Promise<string> {
  const w06 = env.W06_GOVERNANCE
  const layer = layerOverride ?? request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() || crypto.randomUUID()
  const requestId = 'req_' + crypto.randomUUID().replaceAll('-', '')
  if (!w06 || !/^L[2-8]$/.test(layer) || correlationId.length > 256) {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  const response = await w06.fetch(new Request('https://luckread-w06.internal/internal/audit-events/coupon-operation', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W07',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Principal-User-Id': principalId,
      'X-LuckRead-Principal-Layer': layer,
      'X-LuckRead-Correlation-Id': correlationId,
      'X-LuckRead-Request-Id': requestId,
    },
    body: JSON.stringify(body),
  }))
  const value: unknown = await response.json().catch(() => null)
  if ((response.status !== 200 && response.status !== 201) || !value ||
      typeof value !== 'object' || Array.isArray(value) ||
      (value as Record<string, unknown>).eventId !== body.eventId ||
      (value as Record<string, unknown>).targetId !== body.targetId) {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }
  return String(body.eventId)
}

async function reconcileExpiredCouponHolds(
  env: OrderRuntimeEnv,
  request: Request,
  membershipPool: W07WebhookPostgresPool,
  financePool: W07WebhookPostgresPool,
): Promise<void> {
  const candidates = await listExpiredCouponReservationsForReconciliation(membershipPool, 10)
  for (const reservation of candidates) {
    if (reservation.state === 'RESERVED' && reservation.orderId === null) {
      const eventId = 'evt_coupon_expired_' + reservation.reservationId
      const w06AuditEventId = await couponLifecycleAudit(env, request, 'W07_SYSTEM', {
        eventId, targetType: 'CouponReservation', targetId: reservation.reservationId,
        couponId: reservation.couponId, couponVersion: reservation.couponVersion, operation: 'EXPIRED',
        issuerType: reservation.issuerType, productType: reservation.productType, scopeRef: reservation.itemRef,
        currency: reservation.currency, discountMethod: reservation.discountMethod, discountValue: reservation.discountValue,
        subtotalMinor: reservation.subtotalMinor, discountMinor: reservation.discountMinor,
        marketCode: reservation.marketCode, orderId: null, occurredAt: new Date().toISOString(),
      }, 'L7')
      await expireUnattachedCouponReservation(membershipPool, {
        reservationId: reservation.reservationId, actorId: 'W07_SYSTEM',
        requestId: 'req_' + reservation.reservationId, correlationId: 'corr_' + reservation.reservationId,
        w06AuditEventId,
      })
    } else if (reservation.state === 'ORDER_ATTACHED' && reservation.orderId) {
      const eventId = 'evt_coupon_released_' + reservation.reservationId
      const w06AuditEventId = await couponLifecycleAudit(env, request, 'W07_SYSTEM', {
        eventId, targetType: 'CouponReservation', targetId: reservation.reservationId,
        couponId: reservation.couponId, couponVersion: reservation.couponVersion, operation: 'RELEASED',
        issuerType: reservation.issuerType, productType: reservation.productType, scopeRef: reservation.itemRef,
        currency: reservation.currency, discountMethod: reservation.discountMethod, discountValue: reservation.discountValue,
        subtotalMinor: reservation.subtotalMinor, discountMinor: reservation.discountMinor,
        marketCode: reservation.marketCode, orderId: reservation.orderId, occurredAt: new Date().toISOString(),
      }, 'L7')
      await releaseCouponReservationAfterFinanceTerminal(membershipPool, financePool, {
        reservationId: reservation.reservationId, orderId: reservation.orderId, actorId: 'W07_SYSTEM',
        requestId: 'req_' + reservation.reservationId, correlationId: 'corr_' + reservation.reservationId,
        w06AuditEventId,
      })
    }
  }
}

async function deterministicCouponReservationId(buyerId: string, idempotencyKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode('luckread:coupon-reservation:v1:' + buyerId + ':' + idempotencyKey),
  )
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return 'cpr_' + hex.slice(0, 32)
}

function hasExpectedBuyerMarketEvidence(
  admission: CommerceOrderMarketAdmission,
  articleSale: boolean,
  marketCode: string,
): boolean {
  if (admission.marketCode !== marketCode ||
      (admission.productType === 'PAID_ARTICLE') !== articleSale) return false;
  if (articleSale) {
    const resolution = admission.buyerMarketResolution;
    return !!resolution && resolution.marketCode === marketCode &&
      resolution.evidenceType === 'EDGE_GEOLOCATION' &&
      resolution.evidenceStatus === 'SERVER_RESOLVED' &&
      typeof resolution.resolvedAt === 'string' && Number.isFinite(Date.parse(resolution.resolvedAt));
  }
  const resolution = admission.buyerMarketResolution;
  if (resolution && resolution.marketCode === marketCode &&
      resolution.evidenceType === 'EDGE_GEOLOCATION' &&
      resolution.evidenceStatus === 'SERVER_RESOLVED' &&
      typeof resolution.resolvedAt === 'string' && Number.isFinite(Date.parse(resolution.resolvedAt))) return true;
  const declaration = admission.buyerMarketDeclaration;
  return !!declaration && declaration.marketCode === marketCode &&
    declaration.evidenceType === 'BUYER_DECLARATION' &&
    declaration.evidenceStatus === 'DECLARED_UNVERIFIED' &&
    typeof declaration.resolvedAt === 'string' && Number.isFinite(Date.parse(declaration.resolvedAt));
}

type OrderRuntimeDependencies = Readonly<{
  createOrder?: typeof createCommerceOrder;
  getOrder?: typeof getCommerceOrderPostgres;
  issueInvoice?: typeof issueInvoiceForOrderPostgres;
  getPostgresPool?: (env: OrderRuntimeEnv) => W07WebhookPostgresPool | undefined;
  getMembershipPool?: (env: OrderRuntimeEnv) => W07WebhookPostgresPool | undefined;
  getOrderCreateStore?: (env: OrderRuntimeEnv) => OrderCreatePersistenceStore | undefined;
  /** Must be an admitted pricing authority that returns immutable offer versions, discounts, and tax decisions. */
  resolvePricing?: (request: unknown, marketAdmission: CommerceOrderMarketAdmission, lineDiscountsMinor?: readonly number[]) => Promise<AuthoritativelyPricedOrder>;
  /** Must resolve the latest active W07 Creator/market admission before any price or order write. */
  resolveMarketAdmission?: (request: unknown) => Promise<CommerceOrderMarketAdmission>;
  previewCoupon?: typeof previewCouponReservation;
  reserveCoupon?: typeof reserveCouponCapacity;
  attachCouponOrder?: typeof attachCouponReservationOrder;
  getCouponByIdempotency?: typeof getCouponReservationByIdempotency;
  reconcileCouponHolds?: typeof reconcileExpiredCouponHolds;
  writeCouponLifecycleAudit?: typeof couponLifecycleAudit;
}>;

type OrderRoute =
  | { operation: 'create'; orderId: null }
  | { operation: 'get'; orderId: string };

const MAX_ORDER_BODY_BYTES = 16_384;

function attachMarketAdmissionSnapshot(
  priced: AuthoritativelyPricedOrder,
  admission: CommerceOrderMarketAdmission,
): AuthoritativelyPricedOrder {
  const admissionSnapshot = {
    creatorId: admission.creatorId,
    merchantId: admission.merchantId,
    marketCode: admission.marketCode,
    productType: admission.productType,
    admissionId: admission.admissionId,
    admissionVersion: admission.admissionVersion,
    associationVersion: admission.associationVersion,
    declarationVersion: admission.declarationVersion,
    productSellerRole: admission.productSellerRole,
    taxCollectionRole: admission.taxCollectionRole,
    taxPolicyVersion: admission.taxPolicyVersion,
    taxDecisionRef: admission.taxDecisionRef,
    taxCalculationProviderRef: admission.taxCalculationProviderRef,
    pspRouteRef: admission.pspRouteRef,
    pspRoutePolicyRef: admission.pspRoutePolicyRef,
    legalPolicyRef: admission.legalPolicyRef,
    reviewDecisionRef: admission.reviewDecisionRef,
    providerCapabilityDecisionRefs: admission.providerCapabilityDecisionRefs,
    sellerEstablishmentCountry: admission.sellerEstablishmentCountry,
    sellerLegalForm: admission.sellerLegalForm,
    sellerTaxResidenceCountry: admission.sellerTaxResidenceCountry,
    ...(admission.productType !== 'PAID_ARTICLE' && admission.buyerMarketDeclaration
      ? { buyerMarketDeclaration: admission.buyerMarketDeclaration } : {}),
    ...(admission.productType === 'PAID_ARTICLE' && admission.buyerMarketResolution
      ? { buyerMarketResolution: admission.buyerMarketResolution } : {}),
  };
  return {
    ...priced,
    items: priced.items.map((item) => {
      let snapshot: unknown;
      try {
        snapshot = JSON.parse(item.itemSnapshotJson) as unknown;
      } catch {
        throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
      }
      if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
        throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
      }
      const itemSnapshotJson = JSON.stringify({
        ...(snapshot as Record<string, unknown>),
        luckreadMarketAdmission: admissionSnapshot,
      });
      if (new TextEncoder().encode(itemSnapshotJson).byteLength > 65_536) {
        throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
      }
      return { ...item, itemSnapshotJson };
    }),
  };
}

function errorResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message, details: {} }, requestId: 'req_' + crypto.randomUUID() },
    { status, headers: { 'cache-control': 'no-store' } },
  );
}

function resolveRoute(request: Request): OrderRoute | Response | null {
  let segments: string[];
  try {
    segments = new URL(request.url).pathname.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'Invalid order path');
  }

  if (segments[0] !== 'commerce' || segments[1] !== 'orders') return null;
  if (request.method === 'POST' && segments.length === 2) {
    return { operation: 'create', orderId: null };
  }
  if (request.method === 'GET' && segments.length === 3 && segments[2]!.length > 0) {
    return { operation: 'get', orderId: segments[2]! };
  }
  return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
}

async function readBoundedJson(request: Request): Promise<unknown | Response> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    return errorResponse(400, 'VALIDATION_FAILED', 'A JSON order body is required');
  }
  const declaredLengthHeader = request.headers.get('content-length');
  if (declaredLengthHeader !== null) {
    if (!/^\d+$/.test(declaredLengthHeader) || Number(declaredLengthHeader) > MAX_ORDER_BODY_BYTES) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Order request is too large or malformed');
    }
  }
  if (!request.body) return errorResponse(400, 'VALIDATION_FAILED', 'A JSON order body is required');

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_ORDER_BODY_BYTES) {
        await reader.cancel();
        return errorResponse(400, 'VALIDATION_FAILED', 'Order request is too large');
      }
      chunks.push(part.value);
    }
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON order body is required');
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return errorResponse(400, 'VALIDATION_FAILED', 'A valid JSON order body is required');
  }
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

function mapOrderError(error: OrderPersistenceError | SubscriptionRuntimeError): Response {
  if (error instanceof OrderPersistenceError) {
    const message =
      error.code === 'RESOURCE_NOT_FOUND' ? 'Order not found' :
      error.code === 'PRECONDITION_REQUIRED' ? 'Idempotency-Key is required' :
      error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT' ? 'Idempotency-Key was used for a different request' :
      error.code === 'IDEMPOTENCY_IN_PROGRESS' ? 'An order request with this key is still in progress' :
      error.code === 'CONFLICT' ? 'Order request conflicts with the current state' :
      error.code === 'VALIDATION_FAILED' ? 'Order request validation failed' :
      error.code === 'INTEGRITY_VIOLATION' ? 'Order persistence integrity check failed' :
      'Order service unavailable';
    return errorResponse(error.status, error.code, message);
  }

  const message =
    error.code === 'RESOURCE_NOT_FOUND' ? 'Purchasable offer not found' :
    error.code === 'VALIDATION_FAILED' ? 'Order request validation failed' :
    error.code === 'PERMISSION_DENIED' ? 'Permission denied' :
    'Order service unavailable';
  return errorResponse(error.status, error.code, message);
}

/**
 * Internal W01 -> W07 order handler. W01 must authenticate, authorize order.create /
 * order.read, and derive the customer principal before calling this handler. W07
 * binds ownership again in native PostgreSQL queries against the separate D1-04
 * finance domain and never accepts customer/provider fields from the body. The
 * route is private to the existing W07_SUBSCRIPTION service binding.
 */
/** Read-only preflight: checks the exact buyer market against current creator, seller, W06 policy and provider admission. It never prices or writes an order. */
export async function handleCommerceMarketEligibilityRequest(
  request: Request,
  dependencies: Pick<OrderRuntimeDependencies, 'resolveMarketAdmission'>,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/commerce/market-eligibility') return null;
  if (request.method !== 'GET') return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  try {
    const planId = url.searchParams.get('planId');
    const offerId = url.searchParams.get('offerId');
    const itemRef = planId ?? offerId ?? '';
    if (url.searchParams.size !== 1 ||
        !(planId === null ? /^aof_[a-f0-9]{64}$/.test(itemRef) : /^plan_[a-f0-9]{64}$/.test(itemRef))) {
      return errorResponse(400, 'VALIDATION_FAILED', 'A valid membership plan or single-article offer is required');
    }
    const buyerMarketCode = request.headers.get('X-LuckRead-Resolved-Buyer-Market')?.trim() ?? '';
    if (!isCatalogMarketCode(buyerMarketCode)) {
      return errorResponse(400, 'VALIDATION_FAILED', 'A valid buyer billing market is required');
    }
    if (!dependencies.resolveMarketAdmission) {
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market eligibility service unavailable');
    }
    const admission = await dependencies.resolveMarketAdmission({
      items: [{ itemRef, quantity: 1 }],
    });
    const articleSale = offerId !== null;
    if (!hasExpectedBuyerMarketEvidence(admission, articleSale, buyerMarketCode)) {
      return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market eligibility could not be verified');
    }
    return Response.json({
      data: { eligible: true, marketCode: buyerMarketCode, checkedAt: new Date().toISOString() },
      requestId: 'req_' + crypto.randomUUID(),
    }, { status: 200, headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (error instanceof OrderPersistenceError || error instanceof SubscriptionRuntimeError) {
      return mapOrderError(error);
    }
    console.error('W07 market eligibility preflight failed', error);
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Market eligibility service unavailable');
  }
}

export async function handleCommerceOrderRequest(
  request: Request,
  customerId: string,
  env: OrderRuntimeEnv,
  dependencies: OrderRuntimeDependencies = {},
): Promise<Response | null> {
  const route = resolveRoute(request);
  if (route === null) return null;
  if (isResponse(route)) return route;

  try {
    if (route.operation === 'create') {
      const body = await readBoundedJson(request);
      if (isResponse(body)) return body;

      const requestValidation = validateCreateCommerceOrderRequest(body);
      if (!requestValidation.ok) {
        return errorResponse(
          requestValidation.error.status,
          requestValidation.error.code,
          'Order request validation failed',
        );
      }
      const hasGroupSeatPurchase = requestValidation.value.items.some((item) => item.groupWorkspaceId !== undefined)
      if (hasGroupSeatPurchase && (
        requestValidation.value.items.length !== 1 ||
        requestValidation.value.couponCode !== undefined ||
        requestValidation.value.gift === true
      )) {
        return errorResponse(400, 'VALIDATION_FAILED', 'Group seat checkout requires one workspace-scoped item without coupons or gifts')
      }
      const keyValidation = validateOrderCreateIdempotencyKey(request.headers.get('Idempotency-Key'));
      if (!keyValidation.ok) {
        const message = keyValidation.error.code === 'PRECONDITION_REQUIRED'
          ? 'Idempotency-Key is required'
          : 'Idempotency-Key is invalid';
        return errorResponse(keyValidation.error.status, keyValidation.error.code, message);
      }

      const orderCreateStore = (dependencies.getOrderCreateStore ?? getW07OrderCreatePersistenceStore)(env);
      const pool = (dependencies.getPostgresPool ?? getW07PaymentWebhookPostgresPool)(env);
      if (!orderCreateStore || !pool) {
        throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
      }
      const createOrder = dependencies.createOrder ?? createCommerceOrder;
      let pricingWasResolved = false;
      let foundingOfferDetected = false;
      let foundingReservationId: string | null = null;
      let foundingReservation: Awaited<ReturnType<typeof reserveFoundingOfferCapacity>> | null = null;
      let couponReservation: CouponReservation | null = null;
      let membershipPool: W07WebhookPostgresPool | undefined;
      const getMembershipPool = () => {
        membershipPool ??= (dependencies.getMembershipPool ?? getW07MembershipPostgresPool)(env);
        if (!membershipPool) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
        return membershipPool;
      };
      const reservationKey = keyValidation.value;
      const resolvePricingWithReservation = async (validatedRequest: unknown): Promise<AuthoritativelyPricedOrder> => {
        // createCommerceOrder checks an existing idempotency record before invoking
        // this resolver. Exact replays must return their immutable original Order
        // even if a market is later suspended or a pricing provider is unavailable.
        // New orders resolve the current market before pricing and persistence.
        if (!dependencies.resolveMarketAdmission) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
        }
        const buyerMarketCode = request.headers.get('X-LuckRead-Resolved-Buyer-Market')?.trim() ?? '';
        if (!isCatalogMarketCode(buyerMarketCode)) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
        }
        const marketAdmission = await dependencies.resolveMarketAdmission(validatedRequest);
        // Membership retains buyer-declaration semantics; single-article sales
        // require W01's trusted edge-resolved market evidence.
        if (!hasExpectedBuyerMarketEvidence(
          marketAdmission,
          marketAdmission.productType === 'PAID_ARTICLE',
          buyerMarketCode,
        )) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
        }
        if (!dependencies.resolvePricing) {
          throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
        }
        const initialPriced = await dependencies.resolvePricing(validatedRequest, marketAdmission)
        let priced = attachMarketAdmissionSnapshot(initialPriced, marketAdmission)
        const giftIntent = validatedRequest && typeof validatedRequest === 'object' &&
          !Array.isArray(validatedRequest) && (validatedRequest as { gift?: unknown }).gift === true
        const couponCode = validatedRequest && typeof validatedRequest === 'object' &&
          !Array.isArray(validatedRequest)
          ? (validatedRequest as { couponCode?: unknown }).couponCode
          : undefined
        if (giftIntent) {
          if (env.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
          if (couponCode !== undefined || priced.items.length !== 1 || priced.items[0]!.itemType !== 'MEMBERSHIP_PLAN' ||
              priced.items[0]!.quantity !== 1) throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
          const item=priced.items[0]!
          let snapshot:unknown
          try { snapshot=JSON.parse(item.itemSnapshotJson) as unknown } catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500) }
          if (!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500)
          const offer=snapshot as Record<string,unknown>
          if (offer.offerKind!=='STANDARD'||offer.trialPeriodDays!==0||
              (offer.billingInterval!=='MONTHLY'&&offer.billingInterval!=='YEARLY')||
              offer.planId!==item.itemRef||offer.planVersion!==Number(item.itemVersion)||
              typeof offer.creatorId!=='string'||offer.sellerRole!=='CREATOR'||offer.sellerId!==offer.creatorId) {
            throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
          }
          const itemSnapshotJson=JSON.stringify({...offer,membershipGift:{version:1}})
          if(new TextEncoder().encode(itemSnapshotJson).byteLength>65_536) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500)
          priced={...priced,items:priced.items.map(value=>value===item?{...value,itemSnapshotJson}:value)}
        }
        if (couponCode !== undefined) {
          if (typeof couponCode !== 'string' || priced.items.length !== 1 ||
              !['MEMBERSHIP_PLAN', 'SINGLE_ARTICLE'].includes(priced.items[0]!.itemType) ||
              !marketAdmission.creatorId) {
            throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
          }
          const couponItem = priced.items[0]!
          const productType = couponItem.itemType === 'SINGLE_ARTICLE' ? 'SINGLE_ARTICLE' : 'MEMBERSHIP_PLAN'
          const subtotalMinor = couponItem.unitAmountMinor * couponItem.quantity
          if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor < 1 ||
              couponItem.currency !== priced.currency) {
            throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
          }
          await (dependencies.reconcileCouponHolds ?? reconcileExpiredCouponHolds)(env, request, getMembershipPool(), pool)
          const quote = await (dependencies.previewCoupon ?? previewCouponReservation)(getMembershipPool(), {
            couponCode,
            buyerId: customerId,
            creatorId: marketAdmission.creatorId,
            productType,
            itemRef: couponItem.itemRef,
            currency: priced.currency,
            subtotalMinor,
            marketCode: buyerMarketCode,
          })
          const reservationId = await deterministicCouponReservationId(customerId, reservationKey)
          const eventId = 'evt_coupon_reserved_' + reservationId
          const occurredAt = new Date().toISOString()
          const w06AuditEventId = await (dependencies.writeCouponLifecycleAudit ?? couponLifecycleAudit)(env, request, customerId, {
            eventId,
            targetType: 'CouponReservation',
            targetId: reservationId,
            couponId: quote.couponId,
            couponVersion: quote.couponVersion,
            operation: 'RESERVED',
            issuerType: quote.issuerType,
            productType: quote.productType,
            scopeRef: quote.itemRef,
            currency: quote.currency,
            discountMethod: quote.discountMethod,
            discountValue: quote.discountValue,
            subtotalMinor: quote.subtotalMinor,
            discountMinor: quote.discountMinor,
            marketCode: quote.marketCode,
            orderId: null,
            occurredAt,
          })
          const correlationId = request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'corr_' + reservationId
          const requestId = 'req_' + reservationId
          couponReservation = await (dependencies.reserveCoupon ?? reserveCouponCapacity)(getMembershipPool(), {
            couponCode,
            reservationId,
            expectedQuote: quote,
            buyerId: customerId,
            creatorId: marketAdmission.creatorId,
            productType,
            itemRef: couponItem.itemRef,
            itemVersion: couponItem.itemVersion,
            marketCode: buyerMarketCode,
            currency: priced.currency,
            subtotalMinor,
            idempotencyKey: reservationKey,
            requestId,
            correlationId,
            w06AuditEventId,
          })
          const discounts = priced.items.map((item, index) =>
            index === 0 ? couponReservation!.discountMinor : 0)
          const discounted = await dependencies.resolvePricing(validatedRequest, marketAdmission, discounts)
          if (discounted.currency !== priced.currency || discounted.items.length !== priced.items.length ||
              discounted.items.some((item, index) => {
                const gross = priced.items[index]!
                return item.itemRef !== gross.itemRef || item.itemVersion !== gross.itemVersion ||
                  item.itemType !== gross.itemType || item.quantity !== gross.quantity ||
                  item.unitAmountMinor !== gross.unitAmountMinor || item.currency !== gross.currency ||
                  item.lineDiscountMinor !== discounts[index]
              })) {
            throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
          }
          priced = attachMarketAdmissionSnapshot(discounted, marketAdmission)
          priced = {
            ...priced,
            items: priced.items.map((item) => {
              let snapshot: unknown
              try { snapshot = JSON.parse(item.itemSnapshotJson) as unknown }
              catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500) }
              if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
                throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
              }
              const itemSnapshotJson = JSON.stringify({
                ...(snapshot as Record<string, unknown>),
                luckreadCoupon: {
                  couponId: couponReservation!.couponId,
                  couponVersion: couponReservation!.couponVersion,
                  reservationId: couponReservation!.reservationId,
                  discountMinor: couponReservation!.discountMinor,
                  subtotalMinor: couponReservation!.subtotalMinor,
                  currency: couponReservation!.currency,
                  marketCode: couponReservation!.marketCode,
                  refundPolicy: couponReservation!.refundPolicy,
                },
              })
              if (new TextEncoder().encode(itemSnapshotJson).byteLength > 65_536) {
                throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
              }
              return { ...item, itemSnapshotJson }
            }),
          }
        }
        pricingWasResolved = true;
        const membershipItem = priced.items.find((item) => item.itemType === 'MEMBERSHIP_PLAN');
        if (!membershipItem) return priced;
        let snapshot: unknown;
        try { snapshot = JSON.parse(membershipItem.itemSnapshotJson) as unknown; }
        catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500); }
        if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
          throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
        }
        const offer = snapshot as Record<string, unknown>;
        if (offer.offerKind !== 'FOUNDING') return priced;
        foundingOfferDetected = true;
        const planVersion = Number(membershipItem.itemVersion);
        const validFoundingPrice = offer.priceMode === 'FIXED'
          ? Number.isSafeInteger(offer.priceMinor) && (offer.priceMinor as number) >= 1 &&
            membershipItem.unitAmountMinor === offer.priceMinor
          : offer.priceMode === 'FLEXIBLE' && offer.priceMinor === null &&
            Number.isSafeInteger(offer.minimumPriceMinor) && (offer.minimumPriceMinor as number) >= 1 &&
            Number.isSafeInteger(offer.suggestedPriceMinor) &&
            (offer.suggestedPriceMinor as number) >= (offer.minimumPriceMinor as number) &&
            Number.isSafeInteger(offer.maximumPriceMinor) &&
            (offer.maximumPriceMinor as number) >= (offer.suggestedPriceMinor as number) &&
            (offer.maximumPriceMinor as number) <= 2_147_483_647 &&
            Number.isSafeInteger(offer.selectedAmountMinor) &&
            (offer.selectedAmountMinor as number) >= (offer.minimumPriceMinor as number) &&
            (offer.selectedAmountMinor as number) <= (offer.maximumPriceMinor as number) &&
            membershipItem.unitAmountMinor === offer.selectedAmountMinor;
        if (membershipItem.quantity !== 1 || !/^plan_[a-f0-9]{64}$/.test(membershipItem.itemRef) ||
            !Number.isSafeInteger(planVersion) || planVersion < 1 ||
            membershipItem.itemVersion !== String(planVersion) ||
            offer.planId !== membershipItem.itemRef || offer.planVersion !== planVersion ||
            !Number.isSafeInteger(offer.foundingCapacity) || (offer.foundingCapacity as number) < 1 ||
            (offer.foundingCapacity as number) > 2_147_483_647 ||
            !validFoundingPrice || offer.currency !== membershipItem.currency) {
          throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
        }
        await reconcileExpiredFoundingReservations(getMembershipPool(), pool);
        const reservation = await reserveFoundingOfferCapacity(getMembershipPool(), {
          planId: membershipItem.itemRef,
          planVersion,
          subscriberId: customerId,
          idempotencyKey: reservationKey,
        });
        foundingReservationId = reservation.reservationId;
        foundingReservation = reservation;
        const reservedSnapshot = JSON.stringify({ ...offer, foundingReservationId: reservation.reservationId });
        if (new TextEncoder().encode(reservedSnapshot).byteLength > 65_536) {
          throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
        }
        return {
          ...priced,
          items: priced.items.map((item) => item === membershipItem
            ? { ...item, itemSnapshotJson: reservedSnapshot }
            : item),
        };
      };
      let result: CreateOrderResult;
      try {
        result = await createOrder(
          orderCreateStore,
          customerId,
          request.headers.get('Idempotency-Key'),
          body,
          resolvePricingWithReservation,
        );
      } catch (error) {
        // Only release when the persistence layer reports a definite pre-write
        // validation/reference failure. Ambiguous DB failures retain the short
        // hold for expiry/reconciliation instead of risking a paid unreserved order.
        if (foundingReservationId && error instanceof OrderPersistenceError &&
            (error.code === 'VALIDATION_FAILED' || error.code === 'RESOURCE_NOT_FOUND' ||
             error.code === 'IDEMPOTENCY_KEY_REUSE_CONFLICT')) {
          await releaseUnpaidFoundingReservation(getMembershipPool(), foundingReservationId, 'ORDER_CREATE_FAILED')
            .catch(() => undefined);
        }
        throw error;
      }
      if (!foundingReservation && (!pricingWasResolved || foundingOfferDetected) && !dependencies.createOrder) {
        foundingReservation = await getFoundingReservationByIdempotency(
          getMembershipPool(), customerId, reservationKey,
        );
      }
      if (foundingReservation) {
        if (foundingReservation.state === 'COMMITTED') {
          // A completed payment may be followed by an exact order-create retry.
          // Preserve the original idempotent response only for the same order.
          if (foundingReservation.orderReference !== result.data.orderId) {
            throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500);
          }
        } else if (foundingReservation.state === 'HELD') {
          await attachFoundingReservationOrder(
            getMembershipPool(),
            foundingReservation.reservationId,
            result.data.orderId,
          );
        } else {
          throw new SubscriptionRuntimeError('INVALID_STATE', 409);
        }
      }
      const orderBody = body as { couponCode?: unknown }
      if (typeof orderBody.couponCode === 'string') {
        couponReservation ??= await (dependencies.getCouponByIdempotency ?? getCouponReservationByIdempotency)(getMembershipPool(), customerId, reservationKey)
        if (!couponReservation) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
        if (couponReservation.state === 'RESERVED') {
          const eventId = 'evt_coupon_order_attached_' + couponReservation.reservationId
          const occurredAt = new Date().toISOString()
          const w06AuditEventId = await (dependencies.writeCouponLifecycleAudit ?? couponLifecycleAudit)(env, request, customerId, {
            eventId,
            targetType: 'CouponReservation',
            targetId: couponReservation.reservationId,
            couponId: couponReservation.couponId,
            couponVersion: couponReservation.couponVersion,
            operation: 'ORDER_ATTACHED',
            issuerType: couponReservation.issuerType,
            productType: couponReservation.productType,
            scopeRef: couponReservation.itemRef,
            currency: couponReservation.currency,
            discountMethod: couponReservation.discountMethod,
            discountValue: couponReservation.discountValue,
            subtotalMinor: couponReservation.subtotalMinor,
            discountMinor: couponReservation.discountMinor,
            marketCode: couponReservation.marketCode,
            orderId: result.data.orderId,
            occurredAt,
          })
          couponReservation = await (dependencies.attachCouponOrder ?? attachCouponReservationOrder)(getMembershipPool(), {
            reservationId: couponReservation.reservationId,
            orderId: result.data.orderId,
            actorId: customerId,
            requestId: 'req_' + couponReservation.reservationId,
            correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() || 'corr_' + couponReservation.reservationId,
            w06AuditEventId,
          })
        } else if (couponReservation.orderId !== result.data.orderId ||
            !['ORDER_ATTACHED', 'REDEEMED'].includes(couponReservation.state)) {
          throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
        }
      }
      let giftResponse: Readonly<{giftId:string;status:'PENDING_PAYMENT'|'READY'|'CLAIMED'|'EXPIRED'|'REVOKED'|'REFUND_PENDING'|'REFUNDED';claimToken:string|null}> | undefined
      if (requestValidation.value.gift === true) {
        if (env.MEMBERSHIP_GIFT_ENABLED !== 'true') throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
        if (requestValidation.value.couponCode !== undefined || result.data.items.length !== 1 || result.data.totalMinor < 1) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
        }
        const giftOrder = await pool.query<{
          item_ref:string;item_version:string|number;item_type:string;quantity:string|number;item_snapshot_json:string
        }>(
          "SELECT l.item_ref,l.item_version,l.item_type,l.quantity::text AS quantity,l.item_snapshot_json::text AS item_snapshot_json " +
          "FROM order_lines l INNER JOIN orders o ON o.order_id=l.order_id " +
          "WHERE l.order_id=$1 AND o.customer_id=$2 ORDER BY l.order_line_id LIMIT 2",
          [result.data.orderId,customerId])
        if (giftOrder.rows.length !== 1) throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500)
        const line=giftOrder.rows[0]!
        let snapshot:unknown
        try { snapshot=JSON.parse(line.item_snapshot_json) as unknown } catch { throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500) }
        if (line.item_type!=='MEMBERSHIP_PLAN'||line.quantity!=='1'||
            !snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)) {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
        }
        const offer=snapshot as Record<string,unknown>
        const planVersion=Number(line.item_version)
        if (offer.membershipGift===undefined||!offer.membershipGift||typeof offer.membershipGift!=='object'||
            (offer.membershipGift as Record<string,unknown>).version!==1||
            offer.planId!==line.item_ref||!Number.isSafeInteger(planVersion)||planVersion<1||
            offer.planVersion!==planVersion||typeof offer.creatorId!=='string'||offer.sellerRole!=='CREATOR'||
            offer.sellerId!==offer.creatorId||offer.offerKind!=='STANDARD'||offer.trialPeriodDays!==0||
            (offer.billingInterval!=='MONTHLY'&&offer.billingInterval!=='YEARLY')||
            typeof offer.currency!=='string'||offer.currency!==result.data.currency||
            !Number.isSafeInteger(offer.priceMinor)&&offer.priceMode!=='FLEXIBLE') {
          throw new SubscriptionRuntimeError('VALIDATION_FAILED',400)
        }
        const now=new Date().toISOString()
        const tokenBytes=crypto.getRandomValues(new Uint8Array(32))
        const claimToken=Array.from(tokenBytes,b=>b.toString(16).padStart(2,'0')).join('')
        const giftDigest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('luckread:membership-gift:v1:'+result.data.orderId))
        const giftId='gift_'+Array.from(new Uint8Array(giftDigest),b=>b.toString(16).padStart(2,'0')).join('')
        const created=await createPendingMembershipGift(getMembershipPool(),{
          giftId,orderId:result.data.orderId,purchaserId:customerId,
          planId:line.item_ref,planVersion,ownerType:'CREATOR',ownerId:offer.creatorId,
          entitlementKey:'creator.membership',resourceScopeType:'CREATOR',resourceScopeId:offer.creatorId,
          durationDays:offer.billingInterval==='MONTHLY'?30:365,claimToken,
          claimExpiresAt:new Date(Date.parse(now)+90*86400000).toISOString(),
          idempotencyKey:reservationKey,correlationId:request.headers.get('X-LuckRead-Correlation-Id')?.trim()||'gift:'+result.data.orderId,now,
        })
        let giftStatus:'PENDING_PAYMENT'|'READY'|'CLAIMED'|'EXPIRED'|'REVOKED'|'REFUND_PENDING'|'REFUNDED'='PENDING_PAYMENT'
        let tokenAvailable=created
        if(!created){
          const rotated=await rotateMembershipGiftClaimToken(getMembershipPool(),{
            giftId,purchaserId:customerId,claimToken,
            claimExpiresAt:new Date(Date.parse(now)+90*86400000).toISOString(),
            idempotencyKey:'gift-token-rotation:'+crypto.randomUUID(),
            correlationId:request.headers.get('X-LuckRead-Correlation-Id')?.trim()||'gift:'+result.data.orderId,
            now,
          })
          if(!['PENDING_PAYMENT','READY','CLAIMED','EXPIRED','REVOKED','REFUND_PENDING','REFUNDED'].includes(rotated.status))
            throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION',500)
          giftStatus=rotated.status as typeof giftStatus
          tokenAvailable=rotated.rotated
        }
        giftResponse={giftId,status:giftStatus,claimToken:tokenAvailable?claimToken:null}
      }
      // Invoice issuance is replay-safe on (INVOICE, order_id) and runs in the
      // same Neon D1-04 finance domain as the Order, never through a D1 facade.
      const issueInvoice = dependencies.issueInvoice ?? issueInvoiceForOrderPostgres;
      await issueInvoice(pool, customerId, result.data.orderId);
      return Response.json(
        { data: giftResponse ? { ...result.data, gift: giftResponse } : result.data, requestId: 'req_' + crypto.randomUUID() },
        { status: result.status, headers: { 'cache-control': 'no-store' } },
      );
    }

    // Order detail is read-only and is owner-scoped within the D1-04 Neon
    // finance database. The native reader uses a repeatable-read snapshot.
    const pool = (dependencies.getPostgresPool ?? getW07PaymentWebhookPostgresPool)(env);
    if (!pool) throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503);
    const getOrder = dependencies.getOrder ?? getCommerceOrderPostgres;
    const order: CommerceOrderData = await getOrder(pool, customerId, route.orderId);
    return Response.json(
      { data: order, requestId: 'req_' + crypto.randomUUID() },
      { status: 200, headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof OrderPersistenceError || error instanceof SubscriptionRuntimeError) {
      return mapOrderError(error);
    }
    // Never expose database details or turn missing Neon schema into a successful
    // order response.
    console.error('W07 internal order operation failed', error);
    return errorResponse(503, 'SERVICE_UNAVAILABLE', 'Order service unavailable');
  }
}
