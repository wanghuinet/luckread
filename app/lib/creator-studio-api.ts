import { apiRequest } from './api-client';

export type CreatorApplication = {
  application_id: string;
  creator_type: string;
  statement: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  grant_state: string;
  created_at: string;
  updated_at: string;
  decided_at?: string | null;
  decision_reason?: string | null;
  version: number;
};
export type CreatorPlan = {
  planId: string; creatorId: string; planVersion: number; name: string; tier: string;
  billingInterval: 'MONTHLY' | 'YEARLY';
  priceMode: 'FIXED' | 'FLEXIBLE'; priceMinor: number | null;
  minimumPriceMinor: number | null; suggestedPriceMinor: number | null; maximumPriceMinor: number | null;
  offerKind: 'STANDARD' | 'FOUNDING'; foundingCapacity: number | null;
  currency: string; benefits: string[]; status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'RETIRED';
  visibility: 'PRIVATE' | 'PUBLIC'; version: number; etag: string;
  createdAt: string; updatedAt: string;
};
export type CreatorPlanTerms = {
  name: string; tier: string; billingInterval: 'MONTHLY' | 'YEARLY';
  priceMode?: 'FIXED' | 'FLEXIBLE'; priceMinor: number | null;
  minimumPriceMinor?: number | null; suggestedPriceMinor?: number | null; maximumPriceMinor?: number | null;
  offerKind?: 'STANDARD' | 'FOUNDING'; foundingCapacity?: number | null;
  currency: string; benefits: string[];
};
const idPattern = /^plan_[a-f0-9]{64}$/;
const keyPattern = /^[A-Za-z0-9_-]{1,128}$/;
function validKey(key: string) { if (!keyPattern.test(key)) throw new TypeError('A valid idempotency key is required.'); }
function validId(id: string) { if (!idPattern.test(id)) throw new TypeError('Membership plan ID is invalid.'); }
function validEtag(etag: string) { if (!/^"lr-plan-v[1-9][0-9]*"$/.test(etag)) throw new TypeError('A current membership plan ETag is required.'); }
function validTerms(t: CreatorPlanTerms) {
  if (!t || typeof t !== 'object') throw new TypeError('Membership plan terms are invalid.');
  const priceMode = t?.priceMode ?? 'FIXED';
  const offerKind = t?.offerKind ?? 'STANDARD';
  const fixedValid = priceMode === 'FIXED' &&
    Number.isSafeInteger(t.priceMinor) && (t.priceMinor as number) >= 0 &&
    (t.priceMinor as number) <= 2147483647 &&
    (t.minimumPriceMinor == null && t.suggestedPriceMinor == null && t.maximumPriceMinor == null);
  const flexibleValid = priceMode === 'FLEXIBLE' && t.priceMinor === null &&
    Number.isSafeInteger(t.minimumPriceMinor) && (t.minimumPriceMinor as number) >= 1 &&
    Number.isSafeInteger(t.suggestedPriceMinor) && (t.suggestedPriceMinor as number) >= (t.minimumPriceMinor as number) &&
    Number.isSafeInteger(t.maximumPriceMinor) && (t.maximumPriceMinor as number) >= (t.suggestedPriceMinor as number) &&
    (t.maximumPriceMinor as number) <= 2147483647;
  const offerValid = offerKind === 'STANDARD'
    ? t.foundingCapacity == null
    : offerKind === 'FOUNDING' && Number.isSafeInteger(t.foundingCapacity) &&
      (t.foundingCapacity as number) >= 1 && (t.foundingCapacity as number) <= 2147483647 &&
      (priceMode !== 'FIXED' || (t.priceMinor as number) >= 1);
  if (!t || typeof t.name !== 'string' || t.name.trim() !== t.name || !t.name.length || t.name.length > 120 ||
      typeof t.tier !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(t.tier) ||
      !['MONTHLY', 'YEARLY'].includes(t.billingInterval) ||
      !(fixedValid || flexibleValid) || !offerValid ||
      !/^[A-Z]{3}$/.test(t.currency) || !Array.isArray(t.benefits) || t.benefits.length > 20 ||
      !t.benefits.every(x => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= 180) ||
      new Set(t.benefits).size !== t.benefits.length) throw new TypeError('Membership plan terms are invalid.');
}
function canonicalTerms(t: CreatorPlanTerms) {
  const priceMode = t.priceMode ?? 'FIXED';
  return {
    ...t,
    priceMode,
    minimumPriceMinor: priceMode === 'FLEXIBLE' ? t.minimumPriceMinor : null,
    suggestedPriceMinor: priceMode === 'FLEXIBLE' ? t.suggestedPriceMinor : null,
    maximumPriceMinor: priceMode === 'FLEXIBLE' ? t.maximumPriceMinor : null,
    offerKind: t.offerKind ?? 'STANDARD',
    foundingCapacity: t.offerKind === 'FOUNDING' ? t.foundingCapacity : null,
  };
}
export function fetchMyCreatorApplication(options: { signal?: AbortSignal; expectedAccountId?: string } = {}) {
  return apiRequest<unknown>('/creator-applications', { method: 'GET', signal: options.signal, expectedAccountId: options.expectedAccountId });
}
export function submitCreatorApplication(creatorType: string, statement: string, idempotencyKey: string, expectedAccountId?: string) {
  if (!['PERSONAL', 'WRITER', 'VIDEO_CREATOR', 'DEVELOPER', 'ARTIST', 'OTHER'].includes(creatorType)) throw new TypeError('Creator type is invalid.');
  if (typeof statement !== 'string' || statement.trim() !== statement || statement.length > 2000) throw new TypeError('Creator application statement is invalid.');
  validKey(idempotencyKey);
  return apiRequest<unknown>('/creator-applications', { method: 'POST', idempotencyKey, body: JSON.stringify({ creatorType, statement }), expectedAccountId });
}
export function fetchMyCreatorPlans(options: { limit?: number; cursor?: string | null; signal?: AbortSignal; expectedAccountId?: string } = {}) {
  const limit = options.limit ?? 50;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('Creator plan page size must be between 1 and 50.');
  const query = new URLSearchParams({ limit: String(limit) });
  if (options.cursor) query.set('cursor', options.cursor);
  return apiRequest<unknown>('/membership/plans?' + query.toString(), { method: 'GET', signal: options.signal, expectedAccountId: options.expectedAccountId });
}
export function createMyCreatorPlan(terms: CreatorPlanTerms, idempotencyKey: string, expectedAccountId?: string) {
  validTerms(terms); validKey(idempotencyKey);
  return apiRequest<unknown>('/membership/plans', { method: 'POST', idempotencyKey, body: JSON.stringify({ ...canonicalTerms(terms), trialPeriodDays: 0 }), expectedAccountId });
}
export function updateMyCreatorPlan(planId: string, etag: string, terms: CreatorPlanTerms, idempotencyKey: string, expectedAccountId?: string) {
  validId(planId); validEtag(etag); validTerms(terms); validKey(idempotencyKey);
  return apiRequest<unknown>('/membership/plans/' + encodeURIComponent(planId), { method: 'PUT', headers: { 'If-Match': etag }, idempotencyKey, body: JSON.stringify(canonicalTerms(terms)), expectedAccountId });
}
export function publishMyCreatorPlan(planId: string, etag: string, expectedAccountId?: string) {
  validId(planId); validEtag(etag);
  return apiRequest<unknown>('/membership/plans/' + encodeURIComponent(planId) + '/publish', { method: 'POST', headers: { 'If-Match': etag }, expectedAccountId });
}
export function changeMyCreatorPlanLifecycle(planId: string, etag: string, action: 'pause' | 'resume' | 'retire', expectedAccountId?: string) {
  validId(planId); validEtag(etag);
  return apiRequest<unknown>('/membership/plans/' + encodeURIComponent(planId) + '/lifecycle', { method: 'POST', headers: { 'If-Match': etag }, body: JSON.stringify({ action }), expectedAccountId });
}


export type MerchantOnboardingTerms = {
  merchantType: 'INDIVIDUAL' | 'BUSINESS' | 'BRAND' | 'ORGANIZATION' | 'SERVICE_PROVIDER';
  displayName: string;
  identityRef: string;
};
export type CreatorMarketDeclarationTerms = {
  sellerEstablishmentCountry: string;
  sellerLegalForm: 'INDIVIDUAL' | 'SOLE_PROPRIETOR' | 'CORPORATION' | 'LLC' | 'PARTNERSHIP' | 'NONPROFIT' | 'OTHER';
  sellerTaxResidenceCountry: string;
  markets: string[];
};
const marketCodePattern = /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/;
export function createMyMerchantProfile(terms: MerchantOnboardingTerms, idempotencyKey: string, expectedAccountId?: string) {
  if (!terms || !['INDIVIDUAL','BUSINESS','BRAND','ORGANIZATION','SERVICE_PROVIDER'].includes(terms.merchantType) ||
      typeof terms.displayName !== 'string' || !terms.displayName.trim() || terms.displayName.trim() !== terms.displayName || terms.displayName.length > 160 ||
      typeof terms.identityRef !== 'string' || !terms.identityRef.trim() || terms.identityRef.trim() !== terms.identityRef || terms.identityRef.length > 512) {
    throw new TypeError('Merchant onboarding terms are invalid.');
  }
  validKey(idempotencyKey);
  return apiRequest<unknown>('/merchant/onboarding', { method: 'POST', idempotencyKey, body: JSON.stringify(terms), expectedAccountId });
}
export function declareMyCreatorMarkets(merchantId: string, terms: CreatorMarketDeclarationTerms, idempotencyKey: string, expectedAccountId?: string) {
  if (!/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) throw new TypeError('Merchant ID is invalid.');
  if (!terms || !/^[A-Z]{2}$/.test(terms.sellerEstablishmentCountry) ||
      !/^[A-Z]{2}$/.test(terms.sellerTaxResidenceCountry) ||
      !['INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','LLC','PARTNERSHIP','NONPROFIT','OTHER'].includes(terms.sellerLegalForm) ||
      !Array.isArray(terms.markets) || terms.markets.length < 1 || terms.markets.length > 50 ||
      !terms.markets.every(code => typeof code === 'string' && marketCodePattern.test(code)) ||
      new Set(terms.markets).size !== terms.markets.length) {
    throw new TypeError('Creator market declaration terms are invalid.');
  }
  validKey(idempotencyKey);
  return apiRequest<unknown>('/merchants/' + encodeURIComponent(merchantId) + '/markets', {
    method: 'PUT', idempotencyKey, body: JSON.stringify(terms), expectedAccountId,
  });
}


export type CreatorMarketQualificationTerms = {
  declarationVersion: number;
  evidenceRefs: string[];
};
export type CreatorMarketDeclarationRecord = {
  marketCode: string;
  declarationVersion: number;
  state: 'SELECTED' | 'REVIEW_REQUIRED' | 'ACTIVE' | 'SUSPENDED' | 'UNSUPPORTED';
};
function validMerchantId(merchantId: string) {
  if (!/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) throw new TypeError('Merchant ID is invalid.');
}
export function fetchMyCreatorMarkets(merchantId: string, expectedAccountId?: string) {
  validMerchantId(merchantId);
  return apiRequest<unknown>('/merchants/' + encodeURIComponent(merchantId) + '/markets', {
    method: 'GET', expectedAccountId,
  });
}
export function submitMyCreatorMarketQualification(
  merchantId: string,
  marketCode: string,
  terms: CreatorMarketQualificationTerms,
  idempotencyKey: string,
  expectedAccountId?: string,
) {
  validMerchantId(merchantId);
  if (!marketCodePattern.test(marketCode) || !terms ||
      !Number.isSafeInteger(terms.declarationVersion) || terms.declarationVersion < 1 ||
      !Array.isArray(terms.evidenceRefs) || terms.evidenceRefs.length < 1 || terms.evidenceRefs.length > 50 ||
      !terms.evidenceRefs.every(ref => typeof ref === 'string' && ref.length > 0 && ref.length <= 512 &&
        ref === ref.trim() && /^evidence:[A-Za-z0-9:_-]+$/.test(ref)) ||
      new Set(terms.evidenceRefs).size !== terms.evidenceRefs.length) {
    throw new TypeError('Creator market qualification terms are invalid.');
  }
  validKey(idempotencyKey);
  return apiRequest<unknown>(
    '/merchants/' + encodeURIComponent(merchantId) + '/markets/' + encodeURIComponent(marketCode) + '/qualification',
    { method: 'POST', idempotencyKey, body: JSON.stringify(terms), expectedAccountId },
  );
}
