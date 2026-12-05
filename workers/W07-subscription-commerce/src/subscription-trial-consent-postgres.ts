import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { sha256BytesToHex } from '../../W10-async/src/canonical-json-idempotency.js'
import { addTrialDays, parsePlanId, trialSubscriptionId } from './subscription-trial-contract.js'
import { SubscriptionRuntimeError, validateIdempotencyKey, validatePrincipal } from './subscription-runtime.js'


const unavailable = (): never => { throw new SubscriptionRuntimeError('SERVICE_UNAVAILABLE', 503) }

const iso = (value: Date): string => {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) unavailable()
  return value.toISOString()
}

async function digest(value: string): Promise<string> {
  try { return await sha256BytesToHex(new TextEncoder().encode(value)) } catch { return unavailable() }
}

function exactObject(input: unknown, keys: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const value = input as Record<string, unknown>
  if (Object.keys(value).length !== keys.length || Object.keys(value).some((key) => !keys.includes(key))) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  return value
}

type TrialTermsAuditDependencies = Readonly<{
  W06_GOVERNANCE?: Fetcher
  requestId?: string
  correlationId?: string
}>

async function auditTrialTermsIssued(
  dependencies: TrialTermsAuditDependencies,
  consentId: string,
  termsHash: string,
  terms: Record<string, unknown>,
): Promise<void> {
  if (!dependencies.W06_GOVERNANCE) return unavailable()
  const requestId = dependencies.requestId ?? ('req_' + crypto.randomUUID().replaceAll('-', ''))
  const correlationId = dependencies.correlationId ?? ('corr_' + crypto.randomUUID().replaceAll('-', ''))
  const payload = {
    eventId: 'evt_subscription_trial_terms_issued_' + consentId,
    consentId,
    subscriberId: terms.subscriberId,
    creatorId: terms.creatorId,
    planId: terms.planId,
    planVersion: terms.planVersion,
    trialPeriodDays: terms.trialPeriodDays,
    buyerMarketCode: terms.buyerMarketCode,
    termsHash,
    presentedAt: terms.presentedAt,
    expiresAt: terms.expiresAt,
  }
  try {
    const response = await dependencies.W06_GOVERNANCE.fetch(new Request(
      'https://luckread-w06.internal/internal/audit-events/subscription-trial-terms-issued',
      {
        method: 'POST',
        headers: {
          'X-LuckRead-Caller': 'W07',
          'X-LuckRead-Transport-Version': '1.0',
          'X-LuckRead-Correlation-Id': correlationId,
          'X-LuckRead-Request-Id': requestId,
          'X-LuckRead-Principal-User-Id': String(terms.subscriberId ?? ''),
          'content-type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify(payload),
      },
    ))
    const result: unknown = await response.json().catch((): null => null)
    if ((response.status !== 200 && response.status !== 201) ||
        !result || typeof result !== 'object' || Array.isArray(result) ||
        (result as { eventId?: unknown }).eventId !== payload.eventId ||
        (result as { action?: unknown }).action !== 'subscription.trial_terms_issued' ||
        (result as { targetId?: unknown }).targetId !== consentId) {
      throw new Error('trial terms audit not confirmed')
    }
  } catch {
    return unavailable()
  }
}

export async function createTrialTermsPostgres(
  pool: W07WebhookPostgresPool,
  subscriberIdInput: string,
  input: unknown,
  idempotencyKeyInput: string | null,
  dependencies: Readonly<{ now?: () => Date; createId?: () => string; W06_GOVERNANCE?: Fetcher; requestId?: string; correlationId?: string }> = {},
) {
  const subscriberId = validatePrincipal(subscriberIdInput)
  const body = exactObject(input, ['planId', 'buyerMarketCode', 'marketAdmission', 'buyerMarketEvidence'])
  const planId = parsePlanId({ planId: body.planId })
  const buyerMarketCode = typeof body.buyerMarketCode === 'string' ? body.buyerMarketCode : ''
  if (!/^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(buyerMarketCode)) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  const admissionInput = body.marketAdmission
  const evidenceInput = body.buyerMarketEvidence
  if (!admissionInput || typeof admissionInput !== 'object' || Array.isArray(admissionInput) ||
      !evidenceInput || typeof evidenceInput !== 'object' || Array.isArray(evidenceInput)) {
    throw new SubscriptionRuntimeError('PRECONDITION_FAILED', 412)
  }
  const admission = admissionInput as Record<string, unknown>
  const buyerMarketEvidence = evidenceInput as Record<string, unknown>
  const admissionStringFields = [
    'creatorId', 'merchantId', 'marketCode', 'productType', 'admissionId', 'productSellerRole',
    'taxCollectionRole', 'taxDecisionRef', 'taxCalculationProviderRef', 'pspRouteRef',
    'pspRoutePolicyRef', 'legalPolicyRef', 'policyHash', 'policyDecisionId', 'reviewDecisionRef',
    'sellerEstablishmentCountry', 'sellerLegalForm', 'sellerTaxResidenceCountry',
  ]
  const admissionNumberFields = ['admissionVersion', 'associationVersion', 'declarationVersion', 'taxPolicyVersion']
  if (admissionStringFields.some((field) => typeof admission[field] !== 'string' || !(admission[field] as string).trim()) ||
      admissionNumberFields.some((field) => !Number.isSafeInteger(admission[field]) || Number(admission[field]) < 1) ||
      !Array.isArray(admission.providerCapabilityDecisionRefs) ||
      admission.marketCode !== buyerMarketCode || admission.productType !== 'SUBSCRIPTION' ||
      buyerMarketEvidence.marketCode !== buyerMarketCode ||
      buyerMarketEvidence.evidenceStatus !== 'SERVER_RESOLVED' ||
      typeof buyerMarketEvidence.evidenceType !== 'string' || !buyerMarketEvidence.evidenceType.trim() ||
      typeof buyerMarketEvidence.resolvedAt !== 'string' || !Number.isFinite(Date.parse(buyerMarketEvidence.resolvedAt))) {
    throw new SubscriptionRuntimeError('PRECONDITION_FAILED', 412)
  }
  const marketAdmissionSnapshot = Object.fromEntries([
    ...admissionStringFields, ...admissionNumberFields, 'providerCapabilityDecisionRefs',
  ].map((field) => [field, admission[field]]))
  const marketAdmissionJson = JSON.stringify(marketAdmissionSnapshot)
  const buyerMarketEvidenceJson = JSON.stringify(buyerMarketEvidence)
  if (new TextEncoder().encode(marketAdmissionJson).byteLength > 8192 ||
      new TextEncoder().encode(buyerMarketEvidenceJson).byteLength > 4096) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput)
  const idempotencyHash = await digest('trial-terms-present-v1\u0000' + subscriberId + '\u0000' + idempotencyKey)
  const now = iso((dependencies.now ?? (() => new Date()))())
  let plan: {
    plan_id: string; owner_id: string; current_version: number; name: string
    billing_interval: 'MONTHLY' | 'YEARLY'; price_minor: number; currency: string; trial_period_days: number
  } | null
  try {
    const result = await pool.query(
      `SELECT p.plan_id, p.owner_id, p.current_version, v.name, v.billing_interval,
        v.price_minor, v.currency, v.trial_period_days
      FROM membership_plans p
      INNER JOIN membership_plan_versions v
        ON v.plan_id = p.plan_id AND v.plan_version = p.current_version
      WHERE p.plan_id = $1 AND p.owner_type = 'CREATOR'
        AND p.status = 'ACTIVE' AND p.visibility = 'PUBLIC' AND v.price_mode = 'FIXED'
      LIMIT 1`,
      [planId],
    )
    plan = (result.rows[0] as typeof plan) ?? null
  } catch { return unavailable() }
  if (!plan || !plan.owner_id || admission.creatorId !== plan.owner_id || !Number.isSafeInteger(plan.current_version) ||
      !Number.isSafeInteger(plan.trial_period_days) || plan.trial_period_days < 1 ||
      plan.trial_period_days > 30 || !Number.isSafeInteger(plan.price_minor) ||
      plan.price_minor < 1 || !/^[A-Z]{3}$/.test(plan.currency) ||
      !['MONTHLY', 'YEARLY'].includes(plan.billing_interval)) {
    throw new SubscriptionRuntimeError('INVALID_STATE', 409)
  }
  try {
    const replay = await pool.query(
      'SELECT consent_id, terms_hash, terms_json FROM membership_trial_consent_snapshots WHERE subscriber_id = $1 AND idempotency_key_hash = $2 LIMIT 1',
      [subscriberId, idempotencyHash],
    )
    if (replay.rows[0]) {
      const row = replay.rows[0] as { consent_id: string; terms_hash: string; terms_json: string }
      const terms = JSON.parse(row.terms_json) as Record<string, unknown>
      if (terms.planId !== planId || terms.buyerMarketCode !== buyerMarketCode ||
          terms.marketAdmissionId !== admission.admissionId || terms.marketAdmissionVersion !== admission.admissionVersion ||
          JSON.stringify(terms.buyerMarketEvidence) !== buyerMarketEvidenceJson) throw new SubscriptionRuntimeError('CONFLICT', 409)
      await auditTrialTermsIssued(dependencies, row.consent_id, row.terms_hash, terms)
      return { consentId: row.consent_id, termsHash: row.terms_hash, ...terms, replayed: true }
    }
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError) throw error
    return unavailable()
  }
  const trialEndsAt = addTrialDays(now, plan.trial_period_days)
  const expiresAt = iso(new Date(Date.parse(now) + 5 * 60_000))
  const terms = {
    subscriberId, creatorId: plan.owner_id, planId: plan.plan_id, buyerMarketCode, planVersion: plan.current_version,
    planName: plan.name, trialPeriodDays: plan.trial_period_days, trialStartsAt: now,
    trialEndsAt, firstChargeAt: trialEndsAt, firstChargeAmountMinor: plan.price_minor,
    firstChargeAmountBasis: 'PRE_TAX',
    firstChargeTaxDisclosure: 'Applicable taxes, if any, are calculated at the time of charge using the verified billing jurisdiction; the amount shown is before tax.',
    currency: plan.currency, billingInterval: plan.billing_interval,
    renewalCadence: plan.billing_interval, automaticConversion: true,
    cancellationMethod: 'Cancel in LuckRead membership settings before the first charge',
    marketAdmissionId: admission.admissionId, marketAdmissionVersion: admission.admissionVersion,
    buyerMarketEvidence,
    presentedAt: now, expiresAt,
  }
  const termsHash = await digest(JSON.stringify(terms))
  const consentId = 'trc_' + (dependencies.createId ?? (() => crypto.randomUUID().replaceAll('-', '')))()
  try {
    await pool.query(
      `INSERT INTO membership_trial_consent_snapshots
        (consent_id, subscriber_id, creator_id, plan_id, plan_version, trial_period_days,
         billing_interval, price_minor, currency, buyer_market_code, market_admission_json,
         buyer_market_evidence_json, trial_started_at, trial_ends_at, terms_hash, terms_json,
         presented_at, expires_at, created_at, idempotency_key_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,
         $13::timestamptz,$14::timestamptz,$15,$16,$17::timestamptz,$18::timestamptz,$17::timestamptz,$19)`,
      [consentId, subscriberId, plan.owner_id, plan.plan_id, plan.current_version,
        plan.trial_period_days, plan.billing_interval, plan.price_minor, plan.currency, buyerMarketCode,
        marketAdmissionJson, buyerMarketEvidenceJson, now, trialEndsAt, termsHash, JSON.stringify(terms),
        now, expiresAt, idempotencyHash],
    )
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '') : ''
    if (code === '23505') {
      try {
        const replay = await pool.query(
          'SELECT consent_id, terms_hash, terms_json FROM membership_trial_consent_snapshots WHERE subscriber_id = $1 AND idempotency_key_hash = $2 LIMIT 1',
          [subscriberId, idempotencyHash],
        )
        if (replay.rows[0]) {
          const row = replay.rows[0] as { consent_id: string; terms_hash: string; terms_json: string }
          const replayTerms = JSON.parse(row.terms_json) as Record<string, unknown>
          if (replayTerms.planId !== planId || replayTerms.buyerMarketCode !== buyerMarketCode ||
              replayTerms.marketAdmissionId !== admission.admissionId || replayTerms.marketAdmissionVersion !== admission.admissionVersion ||
              JSON.stringify(replayTerms.buyerMarketEvidence) !== buyerMarketEvidenceJson) throw new SubscriptionRuntimeError('CONFLICT', 409)
          await auditTrialTermsIssued(dependencies, row.consent_id, row.terms_hash, replayTerms)
          return { consentId: row.consent_id, termsHash: row.terms_hash, ...replayTerms, replayed: true }
        }
      } catch (replayError) {
        if (replayError instanceof SubscriptionRuntimeError) throw replayError
        return unavailable()
      }
    }
    return unavailable()
  }
  await auditTrialTermsIssued(dependencies, consentId, termsHash, terms)
  return { consentId, termsHash, ...terms, replayed: false }
}

export async function acceptTrialTermsPostgres(
  pool: W07WebhookPostgresPool,
  subscriberIdInput: string,
  input: unknown,
  idempotencyKeyInput: string | null,
  dependencies: Readonly<{ now?: () => Date; requestId?: string; correlationId?: string }> = {},
) {
  const subscriberId = validatePrincipal(subscriberIdInput)
  const body = exactObject(input, ['planId', 'consentId', 'termsHash', 'acceptAutoConversion'])
  if (typeof body.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(body.planId) ||
      typeof body.consentId !== 'string' || !/^trc_(?:[a-f0-9]{32}|[a-f0-9-]{36})$/.test(body.consentId) ||
      typeof body.termsHash !== 'string' || !/^[a-f0-9]{64}$/.test(body.termsHash) ||
      body.acceptAutoConversion !== true) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput)
  const idempotencyHash = await digest('trial-consent-accept-v1\u0000' + subscriberId + '\u0000' + idempotencyKey)
  const now = iso((dependencies.now ?? (() => new Date()))())
  const subscriptionId = await trialSubscriptionId(subscriberId, idempotencyKey)
  const w06AuditEventId = 'evt_subscription_trial_started_' + subscriptionId
  const requestId = dependencies.requestId ?? ('req_' + crypto.randomUUID().replaceAll('-', ''))
  const correlationId = dependencies.correlationId ?? ('corr_' + crypto.randomUUID().replaceAll('-', ''))
  if (!/^req_[A-Za-z0-9_-]{1,124}$/.test(requestId) ||
      !/^[A-Za-z0-9:_-]{1,128}$/.test(correlationId)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  try {
    const replay = await pool.query(
      `SELECT a.acceptance_id, a.subscription_id, a.w06_audit_event_id, a.consent_id, a.terms_hash, a.accepted_at,
        a.request_id, a.correlation_id, s.plan_id, s.buyer_market_code, s.plan_version, s.trial_started_at, s.trial_ends_at
       FROM membership_trial_consent_acceptances a
       INNER JOIN membership_trial_consent_snapshots s ON s.consent_id = a.consent_id
       WHERE a.subscriber_id = $1 AND a.idempotency_key_hash = $2 LIMIT 1`,
      [subscriberId, idempotencyHash],
    )
    if (replay.rows[0]) {
      const row = replay.rows[0] as Record<string, unknown>
      if (row.consent_id !== body.consentId || row.terms_hash !== body.termsHash || row.plan_id !== body.planId) {
        throw new SubscriptionRuntimeError('CONFLICT', 409)
      }
      return {
        acceptanceId: String(row.acceptance_id), subscriptionId: String(row.subscription_id),
        w06AuditEventId: String(row.w06_audit_event_id), consentId: String(row.consent_id), termsHash: String(row.terms_hash), buyerMarketCode: String(row.buyer_market_code), planId: String(row.plan_id),
        planVersion: Number(row.plan_version), trialStartedAt: String(row.trial_started_at),
        trialEndsAt: String(row.trial_ends_at), acceptedAt: new Date(String(row.accepted_at)).toISOString(),
        requestId: String(row.request_id), correlationId: String(row.correlation_id), replayed: true,
      }
    }
    const snapshot = await pool.query(
      `SELECT s.consent_id, s.plan_id, s.plan_version, s.trial_started_at, s.trial_ends_at,
        s.terms_hash
       FROM membership_trial_consent_snapshots s
       INNER JOIN membership_plans p ON p.plan_id = s.plan_id
         AND p.current_version = s.plan_version AND p.status = 'ACTIVE' AND p.visibility = 'PUBLIC'
       WHERE s.consent_id = $1 AND s.subscriber_id = $2 AND s.plan_id = $3
         AND s.terms_hash = $4 AND s.expires_at > $5::timestamptz
       LIMIT 1`,
      [body.consentId, subscriberId, body.planId, body.termsHash, now],
    )
    const row = snapshot.rows[0] as Record<string, unknown> | undefined
    if (!row) throw new SubscriptionRuntimeError('CONFLICT', 409)
    const inserted = await pool.query<{ acceptance_id: string } & Record<string, unknown>>(
      `INSERT INTO membership_trial_consent_acceptances
        (acceptance_id, consent_id, subscriber_id, subscription_id, w06_audit_event_id,
         plan_id, terms_hash, accepted_at, request_id, correlation_id, idempotency_key_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9,$10,$11)
       RETURNING acceptance_id`,
      ['tca_' + crypto.randomUUID().replaceAll('-', ''), body.consentId, subscriberId,
        subscriptionId, w06AuditEventId, body.planId, body.termsHash, now, requestId, correlationId, idempotencyHash],
    )
    const acceptanceId = inserted.rows[0]?.acceptance_id
    if (!acceptanceId) return unavailable()
    return {
      acceptanceId, subscriptionId, w06AuditEventId, consentId: String(row.consent_id), termsHash: String(row.terms_hash), buyerMarketCode: String(row.buyer_market_code),
      planId: String(row.plan_id), planVersion: Number(row.plan_version),
      trialStartedAt: String(row.trial_started_at), trialEndsAt: String(row.trial_ends_at),
      acceptedAt: now, requestId, correlationId, replayed: false,
    }
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError) throw error
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '') : ''
    if (code === '23505') {
      try {
        const replay = await pool.query(
          `SELECT a.acceptance_id, a.subscription_id, a.w06_audit_event_id, a.consent_id, a.terms_hash, a.accepted_at,
            a.request_id, a.correlation_id, s.plan_id, s.plan_version, s.buyer_market_code, s.trial_started_at, s.trial_ends_at
           FROM membership_trial_consent_acceptances a
           INNER JOIN membership_trial_consent_snapshots s ON s.consent_id = a.consent_id
           WHERE a.subscriber_id = $1 AND a.idempotency_key_hash = $2 LIMIT 1`,
          [subscriberId, idempotencyHash],
        )
        const row = replay.rows[0] as Record<string, unknown> | undefined
        if (row && row.consent_id === body.consentId && row.terms_hash === body.termsHash && row.plan_id === body.planId) {
          return {
            acceptanceId: String(row.acceptance_id), subscriptionId: String(row.subscription_id),
            w06AuditEventId: String(row.w06_audit_event_id), consentId: String(row.consent_id), termsHash: String(row.terms_hash),
            buyerMarketCode: String(row.buyer_market_code), planId: String(row.plan_id),
            planVersion: Number(row.plan_version), trialStartedAt: String(row.trial_started_at),
            trialEndsAt: String(row.trial_ends_at), acceptedAt: new Date(String(row.accepted_at)).toISOString(),
            requestId: String(row.request_id), correlationId: String(row.correlation_id), replayed: true,
          }
        }
      } catch { return unavailable() }
      throw new SubscriptionRuntimeError('CONFLICT', 409)
    }
    return unavailable()
  }
}
