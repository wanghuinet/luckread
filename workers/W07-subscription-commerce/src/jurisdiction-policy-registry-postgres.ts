import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

export type JurisdictionPolicyProduct = 'PAID_ARTICLE' | 'PAID_VIDEO' | 'MEMBERSHIP' | 'SUBSCRIPTION'
export type JurisdictionPolicyTransaction = 'INITIAL' | 'RENEWAL' | 'UPGRADE' | 'DOWNGRADE' | 'REFUND' | 'DISPUTE'
export type JurisdictionTaxCollectionRole = 'CREATOR_COLLECTS' | 'PLATFORM_DEEMED_SUPPLIER' | 'MARKETPLACE_FACILITATOR' | 'REQUIRES_REVIEW'

export type JurisdictionPolicySourceReference = Readonly<{
  sourceType: 'OFFICIAL_LEGISLATION' | 'REGULATOR_GUIDANCE' | 'LEGAL_REVIEW' | 'TAX_REVIEW' | 'PROVIDER_CAPABILITY'
  jurisdiction: string
  title: string
  url: string
  provision: string
  retrievedAt: string
  evidenceRef?: string
  capabilityType?: 'TAX_CALCULATION' | 'PAYMENT_PROCESSING'
  providerId?: string
  providerReference?: string
}>

export type CreateJurisdictionPolicyDraftInput = Readonly<{
  policyId: string
  marketCode: string
  productType: JurisdictionPolicyProduct
  transactionType: JurisdictionPolicyTransaction
  taxCollectionRole: JurisdictionTaxCollectionRole
  taxClassificationRef: string
  consumerPolicyRef: string
  sourceReferences: readonly JurisdictionPolicySourceReference[]
  effectiveFrom: string
  effectiveUntil: string | null
  createdAt: string
  actorUserId: string
  requestId: string
}>

export type JurisdictionPolicyDraftResult = Readonly<{
  policyId: string
  marketCode: string
  productType: JurisdictionPolicyProduct
  transactionType: JurisdictionPolicyTransaction
  policyVersion: number
  policyHash: string
  status: 'DRAFT'
  replayed: boolean
}>

export class JurisdictionPolicyRegistryError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}

const products = new Set<JurisdictionPolicyProduct>(['PAID_ARTICLE', 'PAID_VIDEO', 'MEMBERSHIP', 'SUBSCRIPTION'])
const transactions = new Set<JurisdictionPolicyTransaction>(['INITIAL', 'RENEWAL', 'UPGRADE', 'DOWNGRADE', 'REFUND', 'DISPUTE'])
const taxRoles = new Set<JurisdictionTaxCollectionRole>(['CREATOR_COLLECTS', 'PLATFORM_DEEMED_SUPPLIER', 'MARKETPLACE_FACILITATOR', 'REQUIRES_REVIEW'])
const sourceTypes = new Set(['OFFICIAL_LEGISLATION', 'REGULATOR_GUIDANCE', 'LEGAL_REVIEW', 'TAX_REVIEW', 'PROVIDER_CAPABILITY'])

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)
}

async function computePolicyHash(input: CreateJurisdictionPolicyDraftInput, policyVersion: number): Promise<string> {
  const canonicalPolicy = {
    policyId: input.policyId,
    marketCode: input.marketCode,
    productType: input.productType,
    transactionType: input.transactionType,
    policyVersion,
    productSellerRole: 'CREATOR' as const,
    taxCollectionRole: input.taxCollectionRole,
    taxClassificationRef: input.taxClassificationRef,
    consumerPolicyRef: input.consumerPolicyRef,
    sourceReferences: input.sourceReferences.map((source) => ({
      sourceType: source.sourceType,
      jurisdiction: source.jurisdiction,
      title: source.title,
      url: source.url,
      provision: source.provision,
      retrievedAt: source.retrievedAt,
      evidenceRef: source.evidenceRef ?? null,
      capabilityType: source.capabilityType ?? null,
      providerId: source.providerId ?? null,
      providerReference: source.providerReference ?? null,
    })),
    effectiveFrom: new Date(input.effectiveFrom).toISOString(),
    effectiveUntil: input.effectiveUntil === null ? null : new Date(input.effectiveUntil).toISOString(),
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonicalPolicy)))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function validateInput(input: CreateJurisdictionPolicyDraftInput): void {
  if (!/^jpv_[A-Za-z0-9_-]{12,100}$/.test(input.policyId) ||
      !isCatalogMarketCode(input.marketCode) ||
      !products.has(input.productType) ||
      !transactions.has(input.transactionType) ||
      !taxRoles.has(input.taxCollectionRole) ||
      !validText(input.taxClassificationRef, 512) ||
      !validText(input.consumerPolicyRef, 512) ||
      !validText(input.actorUserId, 256) ||
      !/^req_[A-Za-z0-9_-]{1,123}$/.test(input.requestId) ||
      !Number.isFinite(Date.parse(input.effectiveFrom)) ||
      !Number.isFinite(Date.parse(input.createdAt)) ||
      (input.effectiveUntil !== null && (!Number.isFinite(Date.parse(input.effectiveUntil)) || Date.parse(input.effectiveUntil) <= Date.parse(input.effectiveFrom))) ||
      !Array.isArray(input.sourceReferences) || input.sourceReferences.length < 1 || input.sourceReferences.length > 100) {
    throw new JurisdictionPolicyRegistryError('VALIDATION_FAILED', 400)
  }

  const providerRefs=input.sourceReferences.filter(source=>source.sourceType==='PROVIDER_CAPABILITY')
  const taxProviders=providerRefs.filter(source=>source.capabilityType==='TAX_CALCULATION')
  const pspProviders=providerRefs.filter(source=>source.capabilityType==='PAYMENT_PROCESSING')
  if(providerRefs.length!==2||taxProviders.length!==1||pspProviders.length!==1||
    providerRefs.some(source=>source.jurisdiction!==input.marketCode)) {
    throw new JurisdictionPolicyRegistryError('VALIDATION_FAILED',400)
  }

  for (const source of input.sourceReferences) {
    let url: URL
    try { url = new URL(source.url) } catch { throw new JurisdictionPolicyRegistryError('VALIDATION_FAILED', 400) }
    if (!sourceTypes.has(source.sourceType) ||
        !validText(source.jurisdiction, 32) ||
        !validText(source.title, 512) ||
        !validText(source.provision, 1024) ||
        !validText(source.retrievedAt, 64) ||
        !Number.isFinite(Date.parse(source.retrievedAt)) ||
        url.protocol !== 'https:' ||
        (source.evidenceRef !== undefined && !validText(source.evidenceRef, 512)) ||
        (['LEGAL_REVIEW', 'TAX_REVIEW', 'PROVIDER_CAPABILITY'].includes(source.sourceType) &&
          !validText(source.evidenceRef, 512)) ||
        (source.sourceType === 'PROVIDER_CAPABILITY' &&
          (source.jurisdiction !== input.marketCode ||
           !['TAX_CALCULATION','PAYMENT_PROCESSING'].includes(String(source.capabilityType)) ||
           !validText(source.providerId,128) || !validText(source.providerReference,512) ||
           !/^pcrd_[A-Za-z0-9_-]{12,100}$/.test(String(source.evidenceRef))))) {
      throw new JurisdictionPolicyRegistryError('VALIDATION_FAILED', 400)
    }
  }
}

/**
 * Creates a draft only. It cannot approve, publish, activate, or mutate a policy.
 * Approval remains a separately governed W06 decision; the W07 immutable policy
 * table deliberately rejects UPDATE/DELETE.
 */
export async function createJurisdictionPolicyDraftPostgres(
  pool: W07WebhookPostgresPool,
  input: CreateJurisdictionPolicyDraftInput,
): Promise<JurisdictionPolicyDraftResult> {
  validateInput(input)
  const client = await pool.connect()
  let inTransaction = false
  try {
    await client.query('BEGIN')
    inTransaction = true
    const lockKey = [input.marketCode, input.productType, input.transactionType].join(':')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey])
    const prior = await client.query<{ policy_version: number | string; policy_hash: string; status: string }>(
      'SELECT policy_version,policy_hash,status FROM jurisdiction_policy_versions WHERE policy_id=$1 FOR UPDATE',
      [input.policyId],
    )
    if (prior.rows.length) {
      const policyVersion = Number(prior.rows[0]!.policy_version)
      const policyHash = await computePolicyHash(input, policyVersion)
      if (prior.rows[0]!.policy_hash !== policyHash || prior.rows[0]!.status !== 'DRAFT') {
        throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
      }
      await client.query('COMMIT')
      inTransaction = false
      return { policyId: input.policyId, marketCode: input.marketCode, productType: input.productType,
        transactionType: input.transactionType, policyVersion, policyHash, status: 'DRAFT', replayed: true }
    }
    const existing = await client.query<{ policy_version: number | string }>(
      `SELECT policy_version FROM jurisdiction_policy_versions
       WHERE market_code=$1 AND product_type=$2 AND transaction_type=$3
       ORDER BY policy_version DESC LIMIT 1`,
      [input.marketCode, input.productType, input.transactionType],
    )
    const policyVersion = existing.rows.length ? Number(existing.rows[0]!.policy_version) + 1 : 1
    const policyHash = await computePolicyHash(input, policyVersion)
    if (!Number.isSafeInteger(policyVersion) || policyVersion < 1) {
      throw new JurisdictionPolicyRegistryError('SERVICE_UNAVAILABLE', 503)
    }
    await client.query(
      `INSERT INTO jurisdiction_policy_versions
       (policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,status,
        product_seller_role,tax_collection_role,tax_classification_ref,tax_calculation_provider_ref,
        psp_route_policy_ref,consumer_policy_ref,source_references,effective_from,effective_until,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'DRAFT','CREATOR',$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15)`,
      [input.policyId,input.marketCode,input.productType,input.transactionType,policyVersion,policyHash,
       input.taxCollectionRole,input.taxClassificationRef,
       input.sourceReferences.find(source=>source.capabilityType==='TAX_CALCULATION')!.providerReference,
       input.sourceReferences.find(source=>source.capabilityType==='PAYMENT_PROCESSING')!.providerReference,
       input.consumerPolicyRef,
       JSON.stringify(input.sourceReferences.map((source) => ({
         sourceType: source.sourceType,
         jurisdiction: source.jurisdiction,
         title: source.title,
         url: source.url,
         provision: source.provision,
         retrievedAt: source.retrievedAt,
         evidenceRef: source.evidenceRef ?? null,
         capabilityType: source.capabilityType ?? null,
         providerId: source.providerId ?? null,
         providerReference: source.providerReference ?? null,
       }))),input.effectiveFrom,input.effectiveUntil,input.createdAt],
    )
    await client.query(
      `INSERT INTO audit_events
       (event_id,request_id,trace_id,actor_json,action,target_type,target_id,before_json,after_json,reason,ip,user_agent,occurred_at)
       VALUES ($1,$2,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb,$9,NULL,NULL,$10)`,
      ['evt_jurisdiction_policy_'+input.policyId,input.requestId,
       JSON.stringify({actorId:input.actorUserId,actorType:'user'}),
       'jurisdiction.policy.draft_created','JurisdictionPolicyVersion',input.policyId,
       JSON.stringify({status:'NONE'}),
       JSON.stringify({status:'DRAFT',marketCode:input.marketCode,productType:input.productType,transactionType:input.transactionType,policyVersion,sourceReferenceCount:input.sourceReferences.length}),
       'JURISDICTION_POLICY_DRAFT_CREATED',input.createdAt],
    )
    await client.query('COMMIT')
    inTransaction = false
    return {policyId:input.policyId,marketCode:input.marketCode,productType:input.productType,transactionType:input.transactionType,policyVersion,policyHash,status:'DRAFT',replayed:false}
  } catch (error) {
    if (inTransaction) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof JurisdictionPolicyRegistryError) throw error
    const code = (error as { code?: string } | null)?.code
    if (code === '23505') throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
    throw new JurisdictionPolicyRegistryError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}

export type ConsumeJurisdictionPolicyReviewApprovalInput = Readonly<{
  policyId: string
  policyVersion: number
  marketCode: string
  productType: JurisdictionPolicyProduct
  transactionType: JurisdictionPolicyTransaction
  policyHash: string
  decisionId: string
  actorUserId: string
  requestId: string
  correlationId: string
  idempotencyKey: string
  now: string
  providerCapabilityDecisionRefs: readonly Readonly<{ capabilityType: 'TAX_CALCULATION' | 'PAYMENT_PROCESSING'; providerId: string; providerReference: string; decisionId: string }>[]
}>

const reviewApprovalStatus = 'ADMISSION_READY' as const

/**
 * Persists the exact W06 policy decision and both provider-capability decisions
 * as an immutable admission receipt. This does not activate a creator market or
 * authorize a payment; those gates reverify current W06 decisions independently.
 * Policy-version content is never updated.
 */
export async function consumeJurisdictionPolicyReviewApprovalPostgres(
  pool: W07WebhookPostgresPool,
  input: ConsumeJurisdictionPolicyReviewApprovalInput,
): Promise<{
  policyId: string
  policyVersion: number
  policyHash: string
  decisionId: string
  status: typeof reviewApprovalStatus
  admissionReady: true
  replayed: boolean
}> {
  if (!/^jpv_[A-Za-z0-9_-]{12,100}$/.test(input.policyId) ||
      !Number.isSafeInteger(input.policyVersion) || input.policyVersion < 1 ||
      !isCatalogMarketCode(input.marketCode) ||
      !products.has(input.productType) ||
      !transactions.has(input.transactionType) ||
      !/^[a-f0-9]{64}$/.test(input.policyHash) ||
      !/^jprd_[A-Za-z0-9_-]{12,100}$/.test(input.decisionId) ||
      !validText(input.actorUserId, 256) ||
      !/^req_[A-Za-z0-9_-]{1,123}$/.test(input.requestId) ||
      !validText(input.correlationId, 128) ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(input.idempotencyKey) ||
      !Number.isFinite(Date.parse(input.now)) ||
      !Array.isArray(input.providerCapabilityDecisionRefs) || input.providerCapabilityDecisionRefs.length !== 2) {
    throw new JurisdictionPolicyRegistryError('VALIDATION_FAILED', 400)
  }

  const eventId = 'evt_jurisdiction_policy_review_approval_' + input.policyId
  const after = {
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    marketCode: input.marketCode,
    productType: input.productType,
    transactionType: input.transactionType,
    policyHash: input.policyHash,
    decisionId: input.decisionId,
    idempotencyKey: input.idempotencyKey,
    status: reviewApprovalStatus,
    admissionReady: true,
    providerCapabilitiesVerified: true,
    providerCapabilityDecisionRefs: input.providerCapabilityDecisionRefs,
  }
  const client = await pool.connect()
  let inTransaction = false
  try {
    await client.query('BEGIN')
    inTransaction = true
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      'jurisdiction-policy-review-approval:' + input.policyId,
    ])
    const selected = await client.query<Record<string, unknown>>(
      'SELECT policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,status,source_references,tax_calculation_provider_ref,psp_route_policy_ref ' +
      'FROM jurisdiction_policy_versions WHERE policy_id=$1 FOR SHARE',
      [input.policyId],
    )
    const policy = selected.rows[0]
    if (!policy ||
        policy.market_code !== input.marketCode ||
        policy.product_type !== input.productType ||
        policy.transaction_type !== input.transactionType ||
        Number(policy.policy_version) !== input.policyVersion ||
        policy.policy_hash !== input.policyHash ||
        policy.status !== 'DRAFT' || !Array.isArray(policy.source_references)) {
      throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
    }

    const sourceReferences = typeof policy.source_references === 'string' ? JSON.parse(policy.source_references) : policy.source_references
    const providerSources = Array.isArray(sourceReferences) ? sourceReferences.filter((source: Record<string, unknown>) => source.sourceType === 'PROVIDER_CAPABILITY') : []
    const tax = input.providerCapabilityDecisionRefs.find((item) => item.capabilityType === 'TAX_CALCULATION')
    const psp = input.providerCapabilityDecisionRefs.find((item) => item.capabilityType === 'PAYMENT_PROCESSING')
    const taxSource = providerSources.find((source: Record<string, unknown>) => source.capabilityType === 'TAX_CALCULATION') as Record<string, unknown> | undefined
    const pspSource = providerSources.find((source: Record<string, unknown>) => source.capabilityType === 'PAYMENT_PROCESSING') as Record<string, unknown> | undefined
    if (providerSources.length !== 2 || !tax || !psp || !taxSource || !pspSource ||
        taxSource.evidenceRef !== tax.decisionId || taxSource.providerId !== tax.providerId || taxSource.providerReference !== tax.providerReference ||
        pspSource.evidenceRef !== psp.decisionId || pspSource.providerId !== psp.providerId || pspSource.providerReference !== psp.providerReference ||
        taxSource.jurisdiction !== input.marketCode || pspSource.jurisdiction !== input.marketCode ||
        tax.providerReference !== policy.tax_calculation_provider_ref || psp.providerReference !== policy.psp_route_policy_ref) {
      throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
    }
    const receiptId = 'jpar_' + input.policyId.slice(4) + '_' + input.policyVersion
    await client.query(
      `INSERT INTO jurisdiction_policy_admission_receipts
       (receipt_id,policy_id,market_code,product_type,transaction_type,policy_version,policy_hash,
        policy_decision_id,tax_provider_id,tax_provider_reference,tax_capability_decision_id,
        psp_provider_id,psp_provider_reference,psp_capability_decision_id,admitted_by_user_id,
        request_id,correlation_id,idempotency_key,admitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       ON CONFLICT (policy_id,policy_version) DO NOTHING`,
      [receiptId,input.policyId,input.marketCode,input.productType,input.transactionType,input.policyVersion,input.policyHash,
       input.decisionId,tax.providerId,tax.providerReference,tax.decisionId,psp.providerId,psp.providerReference,psp.decisionId,
       input.actorUserId,input.requestId,input.correlationId,input.idempotencyKey,input.now],
    )
    const receipt = await client.query<Record<string, unknown>>(
      'SELECT policy_hash,policy_decision_id,tax_provider_id,tax_provider_reference,tax_capability_decision_id,psp_provider_id,psp_provider_reference,psp_capability_decision_id,idempotency_key FROM jurisdiction_policy_admission_receipts WHERE policy_id=$1 AND policy_version=$2 FOR SHARE',
      [input.policyId,input.policyVersion],
    )
    const storedReceipt = receipt.rows[0]
    if (!storedReceipt || storedReceipt.policy_hash !== input.policyHash || storedReceipt.policy_decision_id !== input.decisionId ||
        storedReceipt.tax_provider_id !== tax.providerId || storedReceipt.tax_provider_reference !== tax.providerReference ||
        storedReceipt.tax_capability_decision_id !== tax.decisionId || storedReceipt.psp_provider_id !== psp.providerId ||
        storedReceipt.psp_provider_reference !== psp.providerReference || storedReceipt.psp_capability_decision_id !== psp.decisionId ||
        storedReceipt.idempotency_key !== input.idempotencyKey) throw new JurisdictionPolicyRegistryError('CONFLICT',409)

    const previous = await client.query<Record<string, unknown>>(
      'SELECT action,actor_json,after_json FROM audit_events WHERE event_id=$1 FOR UPDATE',
      [eventId],
    )
    if (previous.rows.length) {
      const previousActor = typeof previous.rows[0]!.actor_json === 'string'
        ? JSON.parse(String(previous.rows[0]!.actor_json))
        : previous.rows[0]!.actor_json
      const previousAfter = typeof previous.rows[0]!.after_json === 'string'
        ? JSON.parse(String(previous.rows[0]!.after_json))
        : previous.rows[0]!.after_json
      if (!previousActor || typeof previousActor !== 'object' ||
          (previousActor as Record<string, unknown>).actorId !== input.actorUserId ||
          previous.rows[0]!.action !== 'jurisdiction.policy.review_approval_consumed' ||
          !previousAfter || typeof previousAfter !== 'object' ||
          (previousAfter as Record<string, unknown>).policyId !== input.policyId ||
          (previousAfter as Record<string, unknown>).policyHash !== input.policyHash ||
          (previousAfter as Record<string, unknown>).decisionId !== input.decisionId ||
          (previousAfter as Record<string, unknown>).idempotencyKey !== input.idempotencyKey ||
          Number((previousAfter as Record<string, unknown>).policyVersion) !== input.policyVersion) {
        throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
      }
      await client.query('COMMIT')
      inTransaction = false
      return {
        policyId: input.policyId, policyVersion: input.policyVersion, policyHash: input.policyHash,
        decisionId: input.decisionId, status: reviewApprovalStatus, admissionReady: true, replayed: true,
      }
    }

    const auditSql = [
      'INSERT INTO audit_events',
      '(event_id,request_id,trace_id,actor_json,action,target_type,target_id,before_json,after_json,reason,ip,user_agent,occurred_at)',
      'VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8::jsonb,$9::jsonb,$10,NULL,NULL,$11)',
    ].join(' ')
    await client.query(auditSql, [
      eventId,
      input.requestId,
      input.correlationId,
      JSON.stringify({ actorId: input.actorUserId, actorType: 'user' }),
      'jurisdiction.policy.review_approval_consumed',
      'JurisdictionPolicyVersion',
      input.policyId,
      JSON.stringify({ status: 'DRAFT', policyHash: input.policyHash }),
      JSON.stringify(after),
      'W06_POLICY_AND_PROVIDER_CAPABILITIES_VERIFIED_ADMISSION_RECEIPT_PERSISTED',
      input.now,
    ])
    await client.query('COMMIT')
    inTransaction = false
    return {
      policyId: input.policyId, policyVersion: input.policyVersion, policyHash: input.policyHash,
      decisionId: input.decisionId, status: reviewApprovalStatus, admissionReady: true, replayed: false,
    }
  } catch (error) {
    if (inTransaction) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof JurisdictionPolicyRegistryError) throw error
    const code = (error as { code?: string } | null)?.code
    if (code === '23505') throw new JurisdictionPolicyRegistryError('CONFLICT', 409)
    throw new JurisdictionPolicyRegistryError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}

