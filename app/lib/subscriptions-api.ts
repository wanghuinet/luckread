import { apiRequest } from './api-client';

const COUPON_CODE_PATTERN = /^LR[A-F0-9]{48}$/;

export type SubscriptionStatus =
  | 'PENDING'
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'PAUSED'
  | 'CANCELED'
  | 'EXPIRED';

export type MySubscription = {
  subscriptionId: string;
  subscriberId: string;
  planId: string;
  planVersion: number;
  creatorId: string | null;
  status: SubscriptionStatus;
  startedAt: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAt: string | null;
  updatedAt: string;
  etag: string;
};

export type MySubscriptionPage = {
  docs: MySubscription[];
  limit: number;
  page: number;
  hasNextPage: boolean;
};

type PageOptions = {
  page?: number;
  limit?: number;
  signal?: AbortSignal;
  expectedAccountId?: string;
};

/** Read only the signed-in user's subscription records from W01 -> W07. */
export function fetchMySubscriptionsPage(options: PageOptions = {}) {
  const page = options.page ?? 1;
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    throw new RangeError('Subscription page must be between 1 and 10000.');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('Subscription page size must be between 1 and 50.');
  }

  const query = new URLSearchParams({ limit: String(limit), page: String(page) });
  return apiRequest<unknown>('/memberships/subscriptions?' + query.toString(), {
    method: 'GET',
    signal: options.signal,
    expectedAccountId: options.expectedAccountId,
  });
}


export type ActiveMembershipPlan = {
  planId: string;
  creatorId: string;
  planVersion: number;
  name: string;
  tier: string;
  billingInterval: 'MONTHLY' | 'YEARLY';
  priceMode: 'FIXED' | 'FLEXIBLE';
  priceMinor: number | null;
  minimumPriceMinor: number | null;
  suggestedPriceMinor: number | null;
  maximumPriceMinor: number | null;
  offerKind: 'STANDARD' | 'FOUNDING';
  foundingCapacity: number | null;
  currency: string;
  trialPeriodDays?: number | null;
  benefits: string[];
  createdAt: string;
  updatedAt: string;
};

export type ActiveMembershipPlanPage = {
  docs: ActiveMembershipPlan[];
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
};

type PlanPageOptions = {
  limit?: number;
  cursor?: string | null;
  creatorId?: string;
  signal?: AbortSignal;
  expectedAccountId?: string;
};

/** Read only active/public plans from W01 -> W07; the client never supplies price or owner data. */
export function fetchActiveMembershipPlansPage(options: PlanPageOptions = {}) {
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('Membership plan page size must be between 1 and 50.');
  }
  const creatorId = options.creatorId;
  if (creatorId !== undefined && (
    typeof creatorId !== 'string' ||
    creatorId.length < 1 ||
    creatorId.length > 256 ||
    creatorId.trim() !== creatorId ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(creatorId)
  )) {
    throw new TypeError('Membership plan creator ID is invalid.');
  }
  const cursor = options.cursor ?? null;
  if (cursor !== null && (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 2048)) {
    throw new RangeError('Membership plan cursor must be between 1 and 2048 characters.');
  }

  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set('cursor', cursor);
  if (creatorId !== undefined) query.set('creatorId', creatorId);
  return apiRequest<unknown>('/plans?' + query.toString(), {
    method: 'GET',
    signal: options.signal,
    expectedAccountId: options.expectedAccountId,
  });
}

export type SubscriptionTrialTerms = {
  consentId: string;
  termsHash: string;
  subscriberId: string;
  creatorId: string;
  planId: string;
  buyerMarketCode: string;
  planVersion: number;
  planName: string;
  trialPeriodDays: number;
  trialStartsAt: string;
  trialEndsAt: string;
  firstChargeAt: string;
  firstChargeAmountMinor: number;
  firstChargeAmountBasis: 'PRE_TAX';
  firstChargeTaxDisclosure: string;
  currency: string;
  billingInterval: 'MONTHLY' | 'YEARLY';
  renewalCadence: 'MONTHLY' | 'YEARLY';
  automaticConversion: true;
  cancellationMethod: string;
  presentedAt: string;
  expiresAt: string;
  replayed: boolean;
};

/** Resolve and persist exact server-priced trial terms before showing the consent screen. */
export function createSubscriptionTrialTerms(
  planId: string,
  buyerMarketCode: string,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  if (typeof planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(planId) ||
      typeof buyerMarketCode !== 'string' || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode) ||
      typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError('A valid plan ID, buyer market code and trial terms idempotency key are required.');
  }
  return apiRequest<SubscriptionTrialTerms>('/memberships/subscriptions/trial/terms', {
    method: 'POST',
    idempotencyKey,
    body: JSON.stringify({ planId, buyerMarketCode }),
    expectedAccountId: options.expectedAccountId,
  });
}

/** Accept the exact server-issued trial disclosure and start the trial once. */
export function acceptSubscriptionTrialTerms(
  terms: Pick<SubscriptionTrialTerms, 'planId' | 'consentId' | 'termsHash'>,
  acceptAutoConversion: boolean,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  if (acceptAutoConversion !== true) {
    throw new TypeError('Explicit acceptance of automatic conversion is required.');
  }
  if (typeof terms.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(terms.planId) ||
      typeof terms.consentId !== 'string' || !/^trc_(?:[a-f0-9]{32}|[a-f0-9-]{36})$/.test(terms.consentId) ||
      typeof terms.termsHash !== 'string' || !/^[a-f0-9]{64}$/.test(terms.termsHash) ||
      typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError('The immutable trial terms or idempotency key is invalid.');
  }
  return apiRequest<unknown>('/memberships/subscriptions/trial', {
    method: 'POST',
    idempotencyKey,
    body: JSON.stringify({
      planId: terms.planId,
      consentId: terms.consentId,
      termsHash: terms.termsHash,
      acceptAutoConversion: true,
    }),
    expectedAccountId: options.expectedAccountId,
  });
}

export type SavedPaymentMethodStatus = 'ACTIVE' | 'SETUP_PENDING' | 'NO_RECURRING' | 'REVOCATION_PENDING';
export type SavedPaymentMethodMandateStatus =
  | 'ACTIVE'
  | 'PENDING_PROVIDER_CONFIRMATION'
  | 'REVOKED'
  | 'FAILED'
  | 'EXPIRED'
  | 'NONE';

export type SavedPaymentMethod = {
  savedPaymentMethodId: string;
  paymentMethod: string;
  paymentMethodType: string | null;
  brand: string | null;
  last4: string | null;
  expiryMonth: string | null;
  expiryYear: string | null;
  createdAt: string;
  recurringEnabled: boolean;
  mandateStatus: SavedPaymentMethodMandateStatus;
  status: SavedPaymentMethodStatus;
};

/** Read only verified saved methods owned by the current W02 principal. */
export function fetchSavedPaymentMethods(options: { signal?: AbortSignal; expectedAccountId?: string } = {}) {
  return apiRequest<unknown>('/payment-methods', {
    method: 'GET',
    signal: options.signal,
    expectedAccountId: options.expectedAccountId,
  });
}

/** Revoke provider mandates and remove a saved vault method; 202 means provider webhook confirmation is pending. */
export function revokeSavedPaymentMethod(
  savedPaymentMethodId: string,
  idempotencyKey: string = 'remove_' + savedPaymentMethodId,
  options: { expectedAccountId?: string } = {},
) {
  if (!/^spm_[A-Za-z0-9]{26}$/.test(savedPaymentMethodId)) {
    throw new TypeError('Saved payment method ID is invalid.');
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError('Payment method removal idempotency key is invalid.');
  }
  return apiRequest<unknown>('/payment-methods/' + encodeURIComponent(savedPaymentMethodId), {
    method: 'DELETE',
    idempotencyKey,
    expectedAccountId: options.expectedAccountId,
  });
}

/** Verify a plan is currently purchasable in the buyer-declared market before creating an order. W07 repeats this check during order creation. */
export function checkMembershipMarketEligibility(
  planId: string,
  buyerMarketCode: string,
  options: { expectedAccountId?: string } = {},
) {
  if (typeof planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(planId)) {
    throw new TypeError('A valid published membership plan ID is required.');
  }
  if (typeof buyerMarketCode !== 'string' || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode)) {
    throw new TypeError('A valid buyer billing country/region is required.');
  }
  const query = new URLSearchParams({ planId, buyerMarketCode });
  return apiRequest<unknown>('/commerce/market-eligibility?' + query.toString(), {
    method: 'GET',
    expectedAccountId: options.expectedAccountId,
  });
}

/** Create a customer-owned order for one immutable membership plan version. Price and tax remain server-resolved. */
export function createMembershipOrder(
  planId: string,
  options: { buyerMarketCode: string; selectedAmountMinor?: number; couponCode?: string; gift?: boolean; expectedAccountId?: string },
) {
  if (typeof planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(planId)) {
    throw new TypeError('A valid published membership plan ID is required.');
  }
  const buyerMarketCode = options?.buyerMarketCode;
  if (typeof buyerMarketCode !== 'string' ||
      !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode)) {
    throw new TypeError('A valid buyer billing country/region is required.');
  }
  const couponCode = options.couponCode;
  if (options.gift === true && (couponCode !== undefined || options.selectedAmountMinor !== undefined)) {
    throw new TypeError('Gift orders cannot use coupons or flexible amounts.');
  }
  if (options.gift !== undefined && options.gift !== true) throw new TypeError('Gift intent must be explicitly true.');
  if (couponCode !== undefined && (typeof couponCode !== 'string' || !COUPON_CODE_PATTERN.test(couponCode))) {
    throw new TypeError('A valid generated coupon code is required.');
  }
  // W01 owns authoritative ISO-country validation; APP validates syntax only.
  const selectedAmountMinor = options.selectedAmountMinor;
  if (selectedAmountMinor !== undefined &&
      (!Number.isSafeInteger(selectedAmountMinor) || selectedAmountMinor < 1 ||
       selectedAmountMinor > 2_147_483_647)) {
    throw new RangeError('Selected membership amount must be a positive safe integer minor-unit value.');
  }
  return apiRequest<unknown>('/commerce/orders', {
    method: 'POST',
    body: JSON.stringify({
      buyerMarketCode,
      ...(couponCode === undefined ? {} : { couponCode }),
      ...(options.gift === true ? { gift: true } : {}),
      items: [{
        itemRef: planId,
        quantity: 1,
        ...(selectedAmountMinor === undefined ? {} : { selectedAmountMinor }),
      }],
    }),
    expectedAccountId: options.expectedAccountId,
  });
}

export type ActiveSingleArticleOffer = {
  offerId: string;
  contentId: string;
  creatorId: string;
  status: 'ACTIVE';
  currentVersion: number;
  version: number;
  offer: {
    version: number;
    priceMinor: number;
    currency: string;
    territoryCodes: string[];
  };
};

const ARTICLE_OFFER_ID_PATTERN = /^aof_[a-f0-9]{64}$/;

/** Read only a currently active single-article offer through W01 -> W07. */
export function fetchActiveSingleArticleOffer(
  offerId: string,
  options: { signal?: AbortSignal; expectedAccountId?: string } = {},
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId)) {
    throw new TypeError('A valid single-article offer ID is required.');
  }
  return apiRequest<unknown>('/article-offers/' + encodeURIComponent(offerId), {
    method: 'GET', signal: options.signal, expectedAccountId: options.expectedAccountId,
  });
}

/** Create a creator-owned article offer draft; W01 resolves canonical content ownership/version. */
export function createArticleOfferDraft(
  contentId: string,
  input: { priceMinor: number; currency: string; territoryCodes: string[]; expectedAccountId?: string },
) {
  if (typeof contentId !== 'string' || contentId.length < 1 || contentId.length > 256) {
    throw new TypeError('A valid article content ID is required.');
  }
  if (!Number.isSafeInteger(input.priceMinor) || input.priceMinor < 1 || input.priceMinor > 2_147_483_647 ||
      typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency) ||
      !Array.isArray(input.territoryCodes) || input.territoryCodes.length < 1 ||
      input.territoryCodes.length > 50 ||
      !input.territoryCodes.every(code => typeof code === 'string' && (code === 'WORLDWIDE' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(code))) ||
      new Set(input.territoryCodes).size !== input.territoryCodes.length) {
    throw new TypeError('Article offer terms are invalid.');
  }
  return apiRequest<unknown>('/creator/articles/' + encodeURIComponent(contentId) + '/offers', {
    method: 'POST',
    body: JSON.stringify({
      priceMinor: input.priceMinor, currency: input.currency,
      territoryCodes: input.territoryCodes,
    }),
    expectedAccountId: input.expectedAccountId,
  });
}

/** Revise an unpublished article offer with aggregate-version CAS. */
export function reviseArticleOfferDraft(
  offerId: string,
  ifMatch: string,
  input: { priceMinor: number; currency: string; territoryCodes: string[]; expectedAccountId?: string },
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId) ||
      typeof ifMatch !== 'string' || !/^"lr-offer-v[1-9][0-9]*"$/.test(ifMatch)) {
    throw new TypeError('A valid article offer ID and ETag are required.');
  }
  return apiRequest<unknown>('/creator/article-offers/' + encodeURIComponent(offerId), {
    method: 'PATCH', headers: { 'If-Match': ifMatch },
    body: JSON.stringify({
      priceMinor: input.priceMinor, currency: input.currency,
      territoryCodes: input.territoryCodes,
    }),
    expectedAccountId: input.expectedAccountId,
  });
}

/** Submit creator evidence to W06; content, creator and territories are derived from the stored offer. */
export function submitSingleArticleRights(
  offerId: string,
  input: { rightsBasis: string; evidenceRefs: string[]; effectiveAt: string; expiresAt?: string | null; expectedAccountId?: string },
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId)) {
    throw new TypeError('A valid article offer ID is required.');
  }
  return apiRequest<unknown>('/creator/article-offers/' + encodeURIComponent(offerId) + '/submit-rights', {
    method: 'POST',
    body: JSON.stringify({
      rightsBasis: input.rightsBasis, evidenceRefs: input.evidenceRefs,
      effectiveAt: input.effectiveAt, expiresAt: input.expiresAt ?? null,
    }),
    expectedAccountId: input.expectedAccountId,
  });
}

/** Publish only after current W06 rights and W07 commercial admission succeed. */
export function publishSingleArticleOffer(
  offerId: string, ifMatch: string, options: { expectedAccountId?: string } = {},
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId) ||
      typeof ifMatch !== 'string' || !/^"lr-offer-v[1-9][0-9]*"$/.test(ifMatch)) {
    throw new TypeError('A valid article offer ID and ETag are required.');
  }
  return apiRequest<unknown>('/creator/article-offers/' + encodeURIComponent(offerId) + '/publish', {
    method: 'POST', headers: { 'If-Match': ifMatch }, body: JSON.stringify({}),
    expectedAccountId: options.expectedAccountId,
  });
}

/** Stop new sales without changing existing orders or purchase Grants. */
export function suspendSingleArticleOffer(
  offerId: string, ifMatch: string, reasonCode: string, options: { expectedAccountId?: string } = {},
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId) ||
      typeof ifMatch !== 'string' || !/^"lr-offer-v[1-9][0-9]*"$/.test(ifMatch) ||
      typeof reasonCode !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(reasonCode)) {
    throw new TypeError('A valid article offer ID, ETag and suspension reason are required.');
  }
  return apiRequest<unknown>('/creator/article-offers/' + encodeURIComponent(offerId) + '/suspend', {
    method: 'POST', headers: { 'If-Match': ifMatch }, body: JSON.stringify({ reasonCode }),
    expectedAccountId: options.expectedAccountId,
  });
}

/** Check the buyer-declared market against current seller, provider and W06 rights admission. */
export function checkSingleArticleMarketEligibility(
  offerId: string,
  buyerMarketCode: string,
  options: { expectedAccountId?: string } = {},
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId)) {
    throw new TypeError('A valid single-article offer ID is required.');
  }
  if (typeof buyerMarketCode !== 'string' || !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode)) {
    throw new TypeError('A valid buyer billing country/region is required.');
  }
  const query = new URLSearchParams({ offerId, buyerMarketCode });
  return apiRequest<unknown>('/commerce/market-eligibility?' + query.toString(), {
    method: 'GET', expectedAccountId: options.expectedAccountId,
  });
}

/** Create a customer-owned single-article order; amount, seller and tax remain server-resolved. */
export function createSingleArticleOrder(
  offerId: string,
  options: { buyerMarketCode: string; couponCode?: string; expectedAccountId?: string },
) {
  if (typeof offerId !== 'string' || !ARTICLE_OFFER_ID_PATTERN.test(offerId)) {
    throw new TypeError('A valid single-article offer ID is required.');
  }
  const buyerMarketCode = options?.buyerMarketCode;
  if (typeof buyerMarketCode !== 'string' ||
      !/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode)) {
    throw new TypeError('A valid buyer billing country/region is required.');
  }
  const couponCode = options.couponCode;
  if (couponCode !== undefined && (typeof couponCode !== 'string' || !COUPON_CODE_PATTERN.test(couponCode))) {
    throw new TypeError('A valid generated coupon code is required.');
  }
  return apiRequest<unknown>('/commerce/orders', {
    method: 'POST',
    body: JSON.stringify({ buyerMarketCode, ...(couponCode === undefined ? {} : { couponCode }), items: [{ itemRef: offerId, quantity: 1 }] }),
    expectedAccountId: options.expectedAccountId,
  });
}

/** Create a payment intent for an existing paid order, including single-article orders. */
export function createSingleArticlePaymentIntent(orderId: string, options: { expectedAccountId?: string } = {}) {
  if (typeof orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(orderId)) {
    throw new TypeError('A valid single-article order ID is required.');
  }
  return apiRequest<unknown>('/payments/intents', {
    method: 'POST', body: JSON.stringify({ orderId }), expectedAccountId: options.expectedAccountId,
  });
}

/** Create an unconfirmed Hyperswitch intent for an existing customer-owned order. */
export function createMembershipPaymentIntent(orderId: string, options: { expectedAccountId?: string } = {}) {
  if (typeof orderId !== 'string' || !/^ord_[A-Za-z0-9_-]{1,90}$/.test(orderId)) {
    throw new TypeError('A valid membership order ID is required.');
  }
  return apiRequest<unknown>('/payments/intents', {
    method: 'POST',
    body: JSON.stringify({ orderId }),
    expectedAccountId: options.expectedAccountId,
  });
}


export type SubscriptionPlanSnapshot = {
  planId: string;
  planVersion: number;
  name: string;
  tier: string;
  billingInterval: 'MONTHLY' | 'YEARLY';
  priceMinor: number;
  currency: string;
};

export type SubscriptionPlanChangeType =
  | 'NO_CHANGE'
  | 'UPGRADE'
  | 'DOWNGRADE'
  | 'BILLING_INTERVAL_CHANGE'
  | 'SAME_PRICE_CHANGE';

export type SubscriptionPlanChangePreview = {
  subscriptionId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  currentPlan: SubscriptionPlanSnapshot;
  targetPlan: SubscriptionPlanSnapshot;
  changeType: SubscriptionPlanChangeType;
  effectiveAt: string;
  prorationBaseMinor: number;
  currency: string;
  paymentRequired: boolean;
  prorationBasis: 'LIST_PRICE_DIFFERENCE_BEFORE_DISCOUNTS_AND_TAX';
  pricingFinalized: false;
  remainingPeriodMs: number;
  periodDurationMs: number;
  computedAt: string;
  etag: string;
};

export type SubscriptionPlanUpgradeCheckout = {
  attemptId: string;
  subscriptionId: string;
  status: 'PENDING_PAYMENT' | 'APPLIED';
  order: {
    orderId: string;
    status: string;
    totalMinor: number;
    currency: string;
  };
  proration: {
    amountMinor: number;
    currency: string;
    basis: 'LIST_PRICE_DIFFERENCE_BEFORE_DISCOUNTS_AND_TAX';
    pricingFinalized: true;
  };
  effectiveAt: string | null;
  expiresAt: string;
  replayed: boolean;
};

export type ScheduledSubscriptionPlanChange = {
  changeId: string;
  subscriptionId: string;
  status: 'SCHEDULED' | 'APPLIED';
  changeType: 'DOWNGRADE' | 'BILLING_INTERVAL_CHANGE';
  currentPlanId: string;
  targetPlanId: string;
  targetPlanVersion: number;
  effectiveAt: string;
  replayed: boolean;
};

const SUBSCRIPTION_ID_PATTERN = /^sub_[A-Za-z0-9_-]{1,128}$/;
const PLAN_ID_PATTERN = /^plan_[a-f0-9]{64}$/;
const SUBSCRIPTION_ETAG_PATTERN = /^"lr-v([1-9][0-9]*)"$/;
const SUBSCRIPTION_IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function validateSubscriptionId(subscriptionId: string): string {
  if (typeof subscriptionId !== 'string' || !SUBSCRIPTION_ID_PATTERN.test(subscriptionId)) {
    throw new TypeError('A valid subscription ID is required.');
  }
  return subscriptionId;
}

function validatePlanChangeInput(planId: string, etag: string, idempotencyKey: string): void {
  if (typeof planId !== 'string' || !PLAN_ID_PATTERN.test(planId)) {
    throw new TypeError('A valid published membership plan ID is required.');
  }
  if (typeof etag !== 'string' || !SUBSCRIPTION_ETAG_PATTERN.test(etag)) {
    throw new TypeError('A current subscription ETag is required.');
  }
  if (typeof idempotencyKey !== 'string' || !SUBSCRIPTION_IDEMPOTENCY_PATTERN.test(idempotencyKey)) {
    throw new TypeError('A valid subscription change idempotency key is required.');
  }
}

/** Read one subscriber-owned subscription through W01 -> W07. */
export function fetchMySubscription(subscriptionId: string, options: { signal?: AbortSignal; expectedAccountId?: string } = {}) {
  const id = validateSubscriptionId(subscriptionId);
  return apiRequest<unknown>('/memberships/subscriptions/' + encodeURIComponent(id), {
    method: 'GET',
    signal: options.signal,
    expectedAccountId: options.expectedAccountId,
  });
}

/** Read-only server quote; no order, payment, subscription write, or entitlement is created. */
export function fetchSubscriptionPlanChangePreview(
  subscriptionId: string,
  targetPlanId: string,
  options: { signal?: AbortSignal; expectedAccountId?: string } = {},
) {
  const id = validateSubscriptionId(subscriptionId);
  if (typeof targetPlanId !== 'string' || !PLAN_ID_PATTERN.test(targetPlanId)) {
    throw new TypeError('A valid published membership plan ID is required.');
  }
  const query = new URLSearchParams({ targetPlanId });
  return apiRequest<unknown>(
    '/memberships/subscriptions/' + encodeURIComponent(id) + '/change-plan-preview?' + query.toString(),
    { method: 'GET', signal: options.signal, expectedAccountId: options.expectedAccountId },
  );
}

/** Start the existing W07 upgrade reservation and server-priced checkout, guarded by ETag and idempotency. */
export function createSubscriptionPlanUpgradeCheckout(
  subscriptionId: string,
  planId: string,
  etag: string,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  const id = validateSubscriptionId(subscriptionId);
  validatePlanChangeInput(planId, etag, idempotencyKey);
  return apiRequest<unknown>(
    '/memberships/subscriptions/' + encodeURIComponent(id) + '/change-plan/checkout',
    {
      method: 'POST',
      headers: { 'If-Match': etag },
      idempotencyKey,
      body: JSON.stringify({ planId }),
      expectedAccountId: options.expectedAccountId,
    },
  );
}

/** Schedule a same-interval downgrade at the authoritative current-period boundary. */
export function scheduleSubscriptionPlanDowngrade(
  subscriptionId: string,
  planId: string,
  etag: string,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  const id = validateSubscriptionId(subscriptionId);
  validatePlanChangeInput(planId, etag, idempotencyKey);
  return apiRequest<unknown>(
    '/memberships/subscriptions/' + encodeURIComponent(id) + '/change-plan/schedule',
    {
      method: 'POST',
      headers: { 'If-Match': etag },
      idempotencyKey,
      body: JSON.stringify({ planId }),
      expectedAccountId: options.expectedAccountId,
    },
  );
}

/** Schedule a monthly/yearly interval switch at the current-period boundary. */
export function scheduleSubscriptionBillingIntervalChange(
  subscriptionId: string,
  planId: string,
  etag: string,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  const id = validateSubscriptionId(subscriptionId);
  validatePlanChangeInput(planId, etag, idempotencyKey);
  return apiRequest<unknown>(
    '/memberships/subscriptions/' + encodeURIComponent(id) + '/change-plan/interval-schedule',
    {
      method: 'POST',
      headers: { 'If-Match': etag },
      idempotencyKey,
      body: JSON.stringify({ planId }),
      expectedAccountId: options.expectedAccountId,
    },
  );
}


export type MembershipGiftSummary = {
  giftId: string;
  orderId: string;
  status: 'PENDING_PAYMENT' | 'READY' | 'CLAIMED' | 'EXPIRED' | 'REFUND_PENDING' | 'REFUNDED';
  planId: string;
  durationDays: number;
  purchaserId: string;
  recipientId: string | null;
  claimExpiresAt: string | null;
  claimedAt: string | null;
  grantId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** List only gifts belonging to the signed-in purchaser or recipient. */
export function fetchMyMembershipGifts(options: {
  limit?: number; cursor?: string | null; signal?: AbortSignal; expectedAccountId?: string;
} = {}) {
  const limit = options.limit ?? 20;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new RangeError('Membership gift page size must be between 1 and 50.');
  }
  if (options.cursor !== undefined && options.cursor !== null &&
      (typeof options.cursor !== 'string' || options.cursor.length < 1 || options.cursor.length > 256)) {
    throw new TypeError('Membership gift cursor is invalid.');
  }
  const query = new URLSearchParams({ limit: String(limit) });
  if (options.cursor) query.set('cursor', options.cursor);
  return apiRequest<unknown>('/commerce/membership-gifts?' + query.toString(), {
    method: 'GET', signal: options.signal, expectedAccountId: options.expectedAccountId,
  });
}

/** Claim a one-time gift token; W07 binds the recipient and creates the grant atomically. */
export function claimMembershipGift(
  claimToken: string,
  idempotencyKey: string,
  options: { expectedAccountId?: string } = {},
) {
  if (typeof claimToken !== 'string' || !/^[a-f0-9]{64}$/.test(claimToken) ||
      typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(idempotencyKey)) {
    throw new TypeError('A valid membership gift token and idempotency key are required.');
  }
  return apiRequest<unknown>('/commerce/membership-gifts/claim', {
    method: 'POST', idempotencyKey, body: JSON.stringify({ claimToken }),
    expectedAccountId: options.expectedAccountId,
  });
}
