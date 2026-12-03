/// <reference types="@cloudflare/workers-types" />

import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { isCatalogMarketCode, isOfficiallyAssignedIsoCountryCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

const ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,254}$/
const POLICY_DECISION = /^jprd_[A-Za-z0-9_-]{12,100}$/
const CAPABILITY_DECISION = /^pcrd_[A-Za-z0-9_-]{12,100}$/

export type RenewalAdmissionVerifiers = Readonly<{
  verifySellerReview: (input: Readonly<{
    decisionId: string; creatorId: string; merchantId: string; marketCode: string;
    associationVersion: number; declarationVersion: number; policyVersion: string;
  }>) => Promise<boolean>
  verifyPolicyDecision: (input: Readonly<{
    policyId: string; policyVersion: number; marketCode: string;
    productType: 'MEMBERSHIP' | 'SUBSCRIPTION'; transactionType: 'RENEWAL';
    policyHash: string; decisionId: string;
  }>) => Promise<boolean>
  verifyProviderCapability: (input: Readonly<{
    providerId: string; capabilityType: 'TAX_CALCULATION' | 'PAYMENT_PROCESSING';
    marketCode: string; providerReference: string; decisionId: string;
  }>) => Promise<boolean>
}>

export type RenewalAdmissionSnapshot = Readonly<{
  transactionType: 'RENEWAL'
  productType: 'SUBSCRIPTION'
  creatorId: string
  creatorMarket: Readonly<{
    marketCode: string; sellerAdmissionMarketCode: string; sellerTaxResidenceCountry: string;
    merchantId: string; admissionId: string; admissionVersion: number;
    associationVersion: number; declarationVersion: number; reviewDecisionRef: string; sellerQualificationRef: string
  }>
  buyerMarket: Readonly<{
    marketCode: string; evidenceType: 'BUYER_DECLARATION';
    evidenceStatus: 'DECLARED_UNVERIFIED'; originalOrderId: string;
    originalOrderLineId: string; originalAdmissionRef: string
  }>
  policy: Readonly<{
    transactionType: 'RENEWAL'; productType: 'SUBSCRIPTION';
    policyId: string; policyVersion: number; policyHash: string;
    policyDecisionId: string; taxCollectionRole: string;
    taxProviderId: string; taxProviderReference: string; taxCapabilityDecisionId: string;
    pspProviderId: string; pspProviderReference: string; pspCapabilityDecisionId: string;
    admittedAt: string
  }>
  resolvedAt: string
}>

type DbRow = Record<string, unknown>

export function createRenewalAdmissionVerifiers(w06: Fetcher): RenewalAdmissionVerifiers {
  const call = async (path: string, body: unknown): Promise<boolean> => {
    const response = await w06.fetch(new Request('https://luckread-w06.internal' + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-LuckRead-Caller': 'W07',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': 'W07',
        'X-LuckRead-Principal-Layer': 'L7',
        'X-LuckRead-Correlation-Id': crypto.randomUUID(),
        'X-LuckRead-Request-Id': 'req_' + crypto.randomUUID().replaceAll('-', ''),
      },
      body: JSON.stringify(body),
    }))
    if (!response.ok) throw new Error('W07_RENEWAL_ADMISSION_VERIFIER_UNAVAILABLE')
    const payload: unknown = await response.json().catch(() => null)
    return !!payload && typeof payload === 'object' && !Array.isArray(payload) &&
      (payload as Record<string, unknown>).verified === true
  }
  return {
    verifySellerReview: (input) => call('/internal/merchant-market-reviews/verify-approved-decision', input),
    verifyPolicyDecision: (input) => call('/internal/jurisdiction-policy-reviews/verify-approved-decision', input),
    verifyProviderCapability: (input) => call('/internal/provider-capability-reviews/verify-approved-decision', input),
  }
}


function invalid(): never {
  throw new Error('W07_RENEWAL_ADMISSION_INVALID')
}
function unavailable(): never {
  throw new Error('W07_RENEWAL_ADMISSION_UNAVAILABLE')
}
function bounded(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}
function positive(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}
function parseJson(value: unknown): Record<string, unknown> {
  let parsed = value
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) as unknown } catch { return invalid() }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return invalid()
  return parsed as Record<string, unknown>
}
function parseEntitlementRef(value: unknown): { orderId: string; lineId: string } {
  if (!bounded(value)) return invalid()
  const match = /^commerce-order:([A-Za-z0-9][A-Za-z0-9_-]{0,254}):line:([A-Za-z0-9][A-Za-z0-9_-]{0,254})$/.exec(value)
  if (!match || !ID.test(match[1]!) || !ID.test(match[2]!)) return invalid()
  return { orderId: match[1]!, lineId: match[2]! }
}
function parseProviderRefs(value: unknown, marketCode: string) {
  let parsed = value
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) as unknown } catch { return invalid() }
  }
  if (!Array.isArray(parsed)) return invalid()
  const refs = parsed.filter((entry): entry is Record<string, unknown> =>
    !!entry && typeof entry === 'object' && !Array.isArray(entry) &&
    entry.sourceType === 'PROVIDER_CAPABILITY' && entry.jurisdiction === marketCode &&
    (entry.capabilityType === 'TAX_CALCULATION' || entry.capabilityType === 'PAYMENT_PROCESSING') &&
    bounded(entry.providerId) && bounded(entry.providerReference) &&
    typeof entry.evidenceRef === 'string' && CAPABILITY_DECISION.test(entry.evidenceRef))
  const tax = refs.filter((entry) => entry.capabilityType === 'TAX_CALCULATION')
  const psp = refs.filter((entry) => entry.capabilityType === 'PAYMENT_PROCESSING')
  if (tax.length !== 1 || psp.length !== 1) return invalid()
  return {
    tax: { providerId: tax[0]!.providerId as string, providerReference: tax[0]!.providerReference as string, decisionId: tax[0]!.evidenceRef as string },
    psp: { providerId: psp[0]!.providerId as string, providerReference: psp[0]!.providerReference as string, decisionId: psp[0]!.evidenceRef as string },
  }
}

/**
 * Reconstructs the original buyer declaration from the immutable paid order line,
 * then independently checks the creator's current seller qualification and the
 * buyer-market RENEWAL policy. No INITIAL policy approval is reused.
 */
export async function resolveRenewalAdmissionSnapshot(
  financeDb: W07WebhookPostgresPool,
  input: Readonly<{
    subscriptionId: string; subscriberId: string; creatorId: string;
    entitlementSnapshotRef: string | null; now: string;
  }>,
  verifiers: RenewalAdmissionVerifiers,
): Promise<RenewalAdmissionSnapshot> {
  if (!bounded(input.subscriptionId) || !bounded(input.subscriberId) ||
      !bounded(input.creatorId)) invalid()
  const source = parseEntitlementRef(input.entitlementSnapshotRef)
  let orderRows: DbRow[]
  try {
    const result = await financeDb.query<DbRow>(
      "SELECT o.customer_id, o.status AS order_status, l.order_line_id, l.item_type, l.item_ref, l.item_version, l.item_snapshot_json " +
      "FROM orders o INNER JOIN order_lines l ON l.order_id=o.order_id AND l.quantity=1 " +
      "INNER JOIN payments p ON p.order_id=o.order_id AND p.customer_id=o.customer_id " +
      "AND p.provider='hyperswitch' AND p.status='succeeded' AND p.amount_minor=o.total_minor AND p.currency=o.currency " +
      "WHERE o.order_id=$1 AND l.order_line_id=$2 AND o.confirmed_at IS NOT NULL LIMIT 1",
      [source.orderId, source.lineId],
    )
    orderRows = result.rows
  } catch { return unavailable() }
  const order = orderRows[0]
  if (!order || order.customer_id !== input.subscriberId ||
      !['CONFIRMED', 'COMPLETED'].includes(String(order.order_status)) ||
      order.order_line_id !== source.lineId || order.item_type !== 'MEMBERSHIP_PLAN' ||
      !bounded(order.item_ref) || !bounded(order.item_version)) invalid()
  const item = parseJson(order.item_snapshot_json)
  if (item.planId !== order.item_ref || !positive(item.planVersion) ||
      String(item.planVersion) !== order.item_version || item.creatorId !== input.creatorId) invalid()
  const admission = parseJson(item.luckreadMarketAdmission)
  const declaration = parseJson(admission.buyerMarketDeclaration)
  const sellerAdmissionMarketCode = admission.marketCode
  const creatorMarketCode = admission.sellerEstablishmentCountry
  const sellerTaxResidenceCountry = admission.sellerTaxResidenceCountry
  const buyerMarketCode = declaration.marketCode
  if (admission.creatorId !== input.creatorId ||
      !bounded(admission.merchantId) || !bounded(admission.admissionId) ||
      !isOfficiallyAssignedIsoCountryCode(String(creatorMarketCode)) ||
      !isOfficiallyAssignedIsoCountryCode(String(sellerTaxResidenceCountry)) ||
      !isCatalogMarketCode(String(sellerAdmissionMarketCode)) ||
      declaration.evidenceType !== 'BUYER_DECLARATION' ||
      declaration.evidenceStatus !== 'DECLARED_UNVERIFIED' ||
      !isCatalogMarketCode(String(buyerMarketCode)) ||
      !bounded(declaration.resolvedAt) || !Number.isFinite(Date.parse(declaration.resolvedAt))) invalid()

  let sellerRows: DbRow[]
  try {
    const result = await financeDb.query<DbRow>(
      "WITH latest AS (SELECT DISTINCT ON (creator_id, market_code) * " +
      "FROM merchant_market_admissions WHERE creator_id=$1 AND market_code=$2 " +
      "ORDER BY creator_id, market_code, declaration_version DESC, version DESC) " +
      "SELECT a.admission_id, a.merchant_id, a.market_code, a.seller_establishment_country, a.seller_tax_residence_country, a.version::text AS admission_version, " +
      "a.association_version::text AS association_version, a.declaration_version::text AS declaration_version, " +
      "a.review_decision_ref, a.legal_policy_ref, a.seller_qualification_ref " +
      "FROM latest a JOIN merchant_profiles m ON m.merchant_id=a.merchant_id AND m.status='ACTIVE' " +
      "JOIN creator_merchant_associations c ON c.creator_id=a.creator_id AND c.merchant_id=a.merchant_id " +
      "AND c.version=a.association_version AND c.status='ACTIVE' AND c.effective_at<=$3::timestamptz " +
      "AND (c.expires_at IS NULL OR c.expires_at>$3::timestamptz) " +
      "JOIN merchant_qualifications q ON q.qualification_id=a.seller_qualification_ref " +
      "AND q.merchant_id=a.merchant_id AND q.capability='SUBSCRIPTION' " +
      "AND q.jurisdiction_country=split_part(a.market_code,'-',1) " +
      "AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(a.market_code,'-',2),'') " +
      "AND q.status='APPROVED' AND (q.expires_at IS NULL OR q.expires_at>$3::timestamptz) " +
      "WHERE a.state='ACTIVE' AND a.effective_at<=$3::timestamptz " +
      "AND (a.expires_at IS NULL OR a.expires_at>$3::timestamptz) LIMIT 1",
      [input.creatorId, sellerAdmissionMarketCode, input.now],
    )
    sellerRows = result.rows
  } catch { return unavailable() }
  const seller = sellerRows[0]
  if (!seller || !bounded(seller.merchant_id) || !bounded(seller.admission_id) ||
      seller.seller_establishment_country !== creatorMarketCode ||
      seller.seller_tax_residence_country !== sellerTaxResidenceCountry ||
      !bounded(seller.review_decision_ref) || !bounded(seller.legal_policy_ref) ||
      !bounded(seller.seller_qualification_ref)) invalid()
  const admissionVersion = positive(seller.admission_version)
  const associationVersion = positive(seller.association_version)
  const declarationVersion = positive(seller.declaration_version)
  if (!admissionVersion || !associationVersion || !declarationVersion) invalid()
  let sellerVerified = false
  try {
    sellerVerified = await verifiers.verifySellerReview({
      decisionId: seller.review_decision_ref as string, creatorId: input.creatorId,
      merchantId: seller.merchant_id as string, marketCode: sellerAdmissionMarketCode as string,
      associationVersion, declarationVersion, policyVersion: seller.legal_policy_ref as string,
    })
  } catch { return unavailable() }
  if (!sellerVerified) invalid()

  let policyRows: DbRow[]
  try {
    const result = await financeDb.query<DbRow>(
      "SELECT p.policy_id, p.policy_version::text AS policy_version, p.policy_hash, p.product_type, " +
      "p.transaction_type, p.product_seller_role, p.tax_collection_role, p.tax_calculation_provider_ref, " +
      "p.psp_route_policy_ref, p.source_references, r.policy_decision_id, " +
      "to_char(r.admitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS admitted_at " +
      "FROM jurisdiction_policy_versions p INNER JOIN jurisdiction_policy_admission_receipts r " +
      "ON r.policy_id=p.policy_id AND r.market_code=p.market_code AND r.product_type=p.product_type " +
      "AND r.transaction_type=p.transaction_type AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash " +
      "AND r.tax_provider_reference=p.tax_calculation_provider_ref AND r.psp_provider_reference=p.psp_route_policy_ref " +
      "WHERE p.market_code=$1 AND p.product_type='SUBSCRIPTION' AND p.transaction_type='RENEWAL' " +
      "AND p.product_seller_role='CREATOR' AND p.effective_from<=$2::timestamptz " +
      "AND (p.effective_until IS NULL OR p.effective_until>$2::timestamptz) " +
      "ORDER BY p.policy_version DESC LIMIT 1",
      [buyerMarketCode, input.now],
    )
    policyRows = result.rows
  } catch { return unavailable() }
  const policy = policyRows[0]
  if (!policy || !bounded(policy.policy_id) || !bounded(policy.policy_hash) ||
      !/^[a-f0-9]{64}$/.test(policy.policy_hash) ||
      !bounded(policy.policy_decision_id) || !POLICY_DECISION.test(policy.policy_decision_id) ||
      policy.product_type !== 'SUBSCRIPTION' || policy.transaction_type !== 'RENEWAL' ||
      policy.product_seller_role !== 'CREATOR' || !bounded(policy.tax_collection_role) ||
      !bounded(policy.tax_calculation_provider_ref) || !bounded(policy.psp_route_policy_ref) ||
      !bounded(policy.admitted_at) ||
      !['CREATOR_COLLECTS', 'PLATFORM_DEEMED_SUPPLIER', 'MARKETPLACE_FACILITATOR'].includes(String(policy.tax_collection_role))) invalid()
  const policyVersion = positive(policy.policy_version)
  if (!policyVersion) invalid()
  const providerRefs = parseProviderRefs(policy.source_references, buyerMarketCode as string)
  const taxRef = providerRefs.tax
  const pspRef = providerRefs.psp
  if (taxRef.providerReference !== policy.tax_calculation_provider_ref ||
      pspRef.providerReference !== policy.psp_route_policy_ref) invalid()
  let policyVerified = false
  try {
    policyVerified = await verifiers.verifyPolicyDecision({
      policyId: policy.policy_id, policyVersion, marketCode: buyerMarketCode as string,
      productType: 'SUBSCRIPTION', transactionType: 'RENEWAL',
      policyHash: policy.policy_hash, decisionId: policy.policy_decision_id,
    })
  } catch { return unavailable() }
  if (!policyVerified) invalid()
  try {
    const checks = await Promise.all([
      verifiers.verifyProviderCapability({
        providerId: taxRef.providerId, capabilityType: 'TAX_CALCULATION',
        marketCode: buyerMarketCode as string, providerReference: taxRef.providerReference,
        decisionId: taxRef.decisionId,
      }),
      verifiers.verifyProviderCapability({
        providerId: pspRef.providerId, capabilityType: 'PAYMENT_PROCESSING',
        marketCode: buyerMarketCode as string, providerReference: pspRef.providerReference,
        decisionId: pspRef.decisionId,
      }),
    ])
    if (checks.some((value) => value !== true)) invalid()
  } catch (error) {
    if (error instanceof Error && error.message === 'W07_RENEWAL_ADMISSION_INVALID') throw error
    return unavailable()
  }

  return {
    transactionType: 'RENEWAL',
    productType: 'SUBSCRIPTION',
    creatorId: input.creatorId,
    creatorMarket: {
      marketCode: creatorMarketCode as string, sellerAdmissionMarketCode: sellerAdmissionMarketCode as string,
      sellerTaxResidenceCountry: sellerTaxResidenceCountry as string, merchantId: seller.merchant_id as string,
      admissionId: seller.admission_id as string, admissionVersion, associationVersion,
      declarationVersion, reviewDecisionRef: seller.review_decision_ref as string,
      sellerQualificationRef: seller.seller_qualification_ref as string,
    },
    buyerMarket: {
      marketCode: buyerMarketCode as string, evidenceType: 'BUYER_DECLARATION',
      evidenceStatus: 'DECLARED_UNVERIFIED', originalOrderId: source.orderId,
      originalOrderLineId: source.lineId, originalAdmissionRef: admission.admissionId as string,
    },
    policy: {
      transactionType: 'RENEWAL', productType: 'SUBSCRIPTION',
      policyId: policy.policy_id as string, policyVersion, policyHash: policy.policy_hash as string,
      policyDecisionId: policy.policy_decision_id as string, taxCollectionRole: policy.tax_collection_role as string,
      taxProviderId: taxRef.providerId, taxProviderReference: taxRef.providerReference,
      taxCapabilityDecisionId: taxRef.decisionId, pspProviderId: pspRef.providerId,
      pspProviderReference: pspRef.providerReference, pspCapabilityDecisionId: pspRef.decisionId,
      admittedAt: policy.admitted_at as string,
    },
    resolvedAt: input.now,
  }
}
