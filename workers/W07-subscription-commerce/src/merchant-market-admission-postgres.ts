import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

export type ActiveCreatorMarketAdmission = Readonly<{
  creatorId: string
  merchantId: string
  marketCode: string
  productType: 'PAID_ARTICLE' | 'MEMBERSHIP' | 'SUBSCRIPTION'
  admissionId: string
  admissionVersion: number
  associationVersion: number
  declarationVersion: number
  productSellerRole: 'CREATOR'
  taxCollectionRole: 'CREATOR_COLLECTS' | 'PLATFORM_DEEMED_SUPPLIER' | 'MARKETPLACE_FACILITATOR'
  taxPolicyVersion: number
  taxDecisionRef: string
  taxCalculationProviderRef: string
  pspRouteRef: string
  pspRoutePolicyRef: string
  legalPolicyRef: string
  policyHash: string
  policyDecisionId: string
  reviewDecisionRef: string
  sellerEstablishmentCountry: string
  sellerLegalForm: 'INDIVIDUAL' | 'SOLE_PROPRIETOR' | 'CORPORATION' | 'LLC' | 'PARTNERSHIP' | 'NONPROFIT' | 'OTHER'
  sellerTaxResidenceCountry: string
  providerCapabilityDecisionRefs: readonly Readonly<{ capabilityType:'TAX_CALCULATION'|'PAYMENT_PROCESSING'; providerId:string; providerReference:string; decisionId:string }>[]
  buyerMarketDeclaration?: Readonly<{ marketCode: string; evidenceType: 'BUYER_DECLARATION'; evidenceStatus: 'DECLARED_UNVERIFIED'; resolvedAt: string }>
}>

type AdmissionRow = Record<string, unknown>

function unavailable(): never {
  // Do not disclose whether a creator, merchant or market exists in another scope.
  throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404)
}

/**
 * Resolve the latest W07-owned market admission for a W08-authoritative Creator.
 * marketCode must be supplied by the trusted W01 transaction-jurisdiction resolver;
 * this function deliberately does not infer it from browser input, IP, locale or profile.
 */
export type MerchantMarketReviewDecisionVerifier = (input:Readonly<{decisionId:string;creatorId:string;merchantId:string;marketCode:string;associationVersion:number;declarationVersion:number;policyVersion:string}>)=>Promise<boolean>
export type ProviderCapabilityDecisionVerifier = (input:Readonly<{providerId:string;capabilityType:'TAX_CALCULATION'|'PAYMENT_PROCESSING';marketCode:string;providerReference:string;decisionId:string}>)=>Promise<boolean>
export type JurisdictionPolicyDecisionVerifier = (input:Readonly<{policyId:string;policyVersion:number;marketCode:string;productType:'PAID_ARTICLE'|'MEMBERSHIP'|'SUBSCRIPTION';transactionType:'INITIAL';policyHash:string;decisionId:string}>)=>Promise<boolean>
function parseProviderCapabilityDecisionRefs(value:unknown,marketCode:string):Array<{capabilityType:'TAX_CALCULATION'|'PAYMENT_PROCESSING';providerId:string;providerReference:string;decisionId:string}> {
  let parsed=value
  if(typeof parsed==='string'){try{parsed=JSON.parse(parsed)}catch{return []}}
  if(!Array.isArray(parsed))return []
  const result:Array<{capabilityType:'TAX_CALCULATION'|'PAYMENT_PROCESSING';providerId:string;providerReference:string;decisionId:string}>=[]
  for(const item of parsed){
    if(!item||typeof item!=='object'||Array.isArray(item))continue
    const ref=item as Record<string,unknown>
    if(ref.sourceType!=='PROVIDER_CAPABILITY'||ref.jurisdiction!==marketCode||
      !['TAX_CALCULATION','PAYMENT_PROCESSING'].includes(String(ref.capabilityType))||
      typeof ref.providerId!=='string'||typeof ref.providerReference!=='string'||
      typeof ref.evidenceRef!=='string'||!/^pcrd_[A-Za-z0-9_-]{12,100}$/.test(ref.evidenceRef))continue
    result.push({capabilityType:ref.capabilityType as 'TAX_CALCULATION'|'PAYMENT_PROCESSING',providerId:ref.providerId,providerReference:ref.providerReference,decisionId:ref.evidenceRef})
  }
  return result
}

export async function resolveActiveCreatorMarketAdmission(
  db: W07WebhookPostgresPool,
  creatorId: string,
  marketCode: string,
  verifyReviewDecision: MerchantMarketReviewDecisionVerifier,
  verifyProviderCapabilityDecision: ProviderCapabilityDecisionVerifier,
  verifyJurisdictionPolicyDecision: JurisdictionPolicyDecisionVerifier,
  productType?: 'PAID_ARTICLE',
): Promise<ActiveCreatorMarketAdmission> {
  if (typeof creatorId !== 'string' || creatorId.length < 1 || creatorId.length > 128 ||
      !isCatalogMarketCode(marketCode)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }

  if (productType !== undefined && productType !== 'PAID_ARTICLE') {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const productTypes = productType === 'PAID_ARTICLE' ? ['PAID_ARTICLE'] : ['MEMBERSHIP', 'SUBSCRIPTION']
  const qualificationCapability = productType === 'PAID_ARTICLE' ? 'DIGITAL_GOODS' : 'SUBSCRIPTION'

  let result: { rows: AdmissionRow[] }
  try {
    result = await db.query<AdmissionRow>(
      `WITH latest_admission AS (
         SELECT DISTINCT ON (creator_id, market_code) *
         FROM merchant_market_admissions
         WHERE creator_id = $1 AND market_code = $2
           AND EXISTS (
             SELECT 1 FROM jurisdiction_policy_versions candidate_policy
             WHERE candidate_policy.policy_id = merchant_market_admissions.legal_policy_ref
               AND candidate_policy.market_code = merchant_market_admissions.market_code
               AND candidate_policy.product_type = ANY($3::text[])
               AND candidate_policy.transaction_type = 'INITIAL'
           )
         ORDER BY creator_id, market_code, declaration_version DESC, version DESC
       )
       SELECT
         a.admission_id, a.creator_id, a.merchant_id, a.market_code,
         a.version::text AS admission_version,
         a.association_version::text AS association_version,
         a.declaration_version::text AS declaration_version,
         p.product_seller_role, p.tax_collection_role,
         p.policy_version::text AS tax_policy_version,
         p.policy_hash, p.product_type, p.transaction_type,
         r.policy_decision_id AS policy_decision_id,
         a.tax_decision_ref, p.tax_calculation_provider_ref, p.source_references,
         a.psp_route_ref, p.psp_route_policy_ref,
         a.legal_policy_ref, a.review_decision_ref,
         a.seller_establishment_country, a.seller_legal_form, a.seller_tax_residence_country
       FROM latest_admission a
       JOIN merchant_profiles m
         ON m.merchant_id = a.merchant_id AND m.status = 'ACTIVE'
       JOIN creator_merchant_associations c
         ON c.creator_id = a.creator_id
        AND c.merchant_id = a.merchant_id
        AND c.version = a.association_version
        AND c.status = 'ACTIVE'
        AND c.effective_at <= now()
        AND (c.expires_at IS NULL OR c.expires_at > now())
       JOIN merchant_qualifications q
         ON q.qualification_id = a.seller_qualification_ref
        AND q.merchant_id = a.merchant_id
        AND q.capability = $4
        AND q.jurisdiction_country = split_part(a.market_code, '-', 1)
        AND q.jurisdiction_region IS NOT DISTINCT FROM NULLIF(split_part(a.market_code, '-', 2), '')
        AND q.status = 'APPROVED'
        AND (q.expires_at IS NULL OR q.expires_at > now())
       JOIN jurisdiction_policy_versions p
         ON p.policy_id = a.legal_policy_ref
        AND p.market_code = a.market_code
        AND p.product_type = ANY($3::text[])
        AND p.transaction_type = 'INITIAL'
        AND p.product_seller_role = 'CREATOR'
        AND p.tax_collection_role IN ('CREATOR_COLLECTS', 'PLATFORM_DEEMED_SUPPLIER', 'MARKETPLACE_FACILITATOR')
        AND p.policy_version::text = a.tax_policy_version
        AND p.psp_route_policy_ref = a.psp_route_ref
        AND p.effective_from <= now()
        AND (p.effective_until IS NULL OR p.effective_until > now())
       JOIN jurisdiction_policy_admission_receipts r
         ON r.policy_id=p.policy_id AND r.market_code=p.market_code
        AND r.product_type=p.product_type AND r.transaction_type=p.transaction_type
        AND r.policy_version=p.policy_version AND r.policy_hash=p.policy_hash
        AND r.tax_provider_reference=p.tax_calculation_provider_ref
        AND r.psp_provider_reference=p.psp_route_policy_ref
       WHERE a.state = 'ACTIVE'
         AND a.effective_at <= now()
         AND (a.expires_at IS NULL OR a.expires_at > now())
       LIMIT 1`,
      [creatorId, marketCode, productTypes, qualificationCapability],
    )
  } catch {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503)
  }

  const row = result.rows[0]
  if (!row) unavailable()

  const textFields = [
    'admission_id', 'creator_id', 'merchant_id', 'market_code',
    'tax_decision_ref', 'tax_calculation_provider_ref', 'psp_route_ref',
    'psp_route_policy_ref', 'legal_policy_ref', 'policy_hash', 'policy_decision_id', 'review_decision_ref',
    'seller_establishment_country', 'seller_legal_form', 'seller_tax_residence_country',
  ] as const
  if (textFields.some((field) => typeof row[field] !== 'string' || (row[field] as string).length < 1) ||
      row.product_seller_role !== 'CREATOR' ||
      !['CREATOR_COLLECTS', 'PLATFORM_DEEMED_SUPPLIER', 'MARKETPLACE_FACILITATOR'].includes(String(row.tax_collection_role))) {
    throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
  }
  const numericFields = ['admission_version', 'association_version', 'declaration_version', 'tax_policy_version'] as const
  if (numericFields.some((field) => !Number.isSafeInteger(Number(row[field])) || Number(row[field]) < 1)) {
    throw new SubscriptionRuntimeError('INTEGRITY_VIOLATION', 500)
  }

  let reviewVerified=false
  try {
    reviewVerified=await verifyReviewDecision({
      decisionId:row.review_decision_ref as string,
      creatorId:row.creator_id as string,
      merchantId:row.merchant_id as string,
      marketCode:row.market_code as string,
      associationVersion:Number(row.association_version),
      declarationVersion:Number(row.declaration_version),
      policyVersion:row.legal_policy_ref as string,
    })
  } catch {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
  }
  if(!reviewVerified) unavailable()

  const policyVersion = Number(row.tax_policy_version)
  if (!Number.isSafeInteger(policyVersion) || typeof row.policy_hash !== 'string' ||
      typeof row.policy_decision_id !== 'string' || !/^jprd_[A-Za-z0-9_-]{12,100}$/.test(row.policy_decision_id) ||
      !['PAID_ARTICLE','MEMBERSHIP','SUBSCRIPTION'].includes(String(row.product_type)) || row.transaction_type !== 'INITIAL') unavailable()
  let policyVerified = false
  try {
    policyVerified = await verifyJurisdictionPolicyDecision({
      policyId: row.legal_policy_ref as string,
      policyVersion,
      marketCode: row.market_code as string,
      productType: row.product_type as 'PAID_ARTICLE'|'MEMBERSHIP'|'SUBSCRIPTION',
      transactionType: 'INITIAL',
      policyHash: row.policy_hash,
      decisionId: row.policy_decision_id,
    })
  } catch {
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
  }
  if (!policyVerified) unavailable()

  const providerCapabilityDecisionRefs=parseProviderCapabilityDecisionRefs(row.source_references,marketCode)
  const taxDecisions=providerCapabilityDecisionRefs.filter(x=>x.capabilityType==='TAX_CALCULATION')
  const pspDecisions=providerCapabilityDecisionRefs.filter(x=>x.capabilityType==='PAYMENT_PROCESSING')
  if(taxDecisions.length!==1||pspDecisions.length!==1)unavailable()
  if(taxDecisions[0]!.providerReference!==row.tax_calculation_provider_ref||pspDecisions[0]!.providerReference!==row.psp_route_ref)unavailable()
  try {
    const checks=await Promise.all([
      verifyProviderCapabilityDecision({providerId:taxDecisions[0]!.providerId,capabilityType:'TAX_CALCULATION',marketCode,providerReference:taxDecisions[0]!.providerReference,decisionId:taxDecisions[0]!.decisionId}),
      verifyProviderCapabilityDecision({providerId:pspDecisions[0]!.providerId,capabilityType:'PAYMENT_PROCESSING',marketCode,providerReference:pspDecisions[0]!.providerReference,decisionId:pspDecisions[0]!.decisionId}),
    ])
    if(checks.some(value=>value!==true))unavailable()
  } catch(error) {
    if(error instanceof SubscriptionRuntimeError)throw error
    throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE',503)
  }

  return {
    creatorId: row.creator_id as string,
    merchantId: row.merchant_id as string,
    marketCode: row.market_code as string,
    productType: row.product_type as ActiveCreatorMarketAdmission['productType'],
    admissionId: row.admission_id as string,
    admissionVersion: Number(row.admission_version),
    associationVersion: Number(row.association_version),
    declarationVersion: Number(row.declaration_version),
    productSellerRole: 'CREATOR',
    taxCollectionRole: row.tax_collection_role as ActiveCreatorMarketAdmission['taxCollectionRole'],
    taxPolicyVersion: Number(row.tax_policy_version),
    taxDecisionRef: row.tax_decision_ref as string,
    taxCalculationProviderRef: row.tax_calculation_provider_ref as string,
    pspRouteRef: row.psp_route_ref as string,
    pspRoutePolicyRef: row.psp_route_policy_ref as string,
    legalPolicyRef: row.legal_policy_ref as string,
    policyHash: row.policy_hash as string,
    policyDecisionId: row.policy_decision_id as string,
    reviewDecisionRef: row.review_decision_ref as string,
    providerCapabilityDecisionRefs,
    sellerEstablishmentCountry: row.seller_establishment_country as string,
    sellerLegalForm: row.seller_legal_form as ActiveCreatorMarketAdmission['sellerLegalForm'],
    sellerTaxResidenceCountry: row.seller_tax_residence_country as string,
    buyerMarketDeclaration: {
      marketCode: row.market_code as string,
      evidenceType: 'BUYER_DECLARATION',
      evidenceStatus: 'DECLARED_UNVERIFIED',
      resolvedAt: new Date().toISOString(),
    },
  }
}
