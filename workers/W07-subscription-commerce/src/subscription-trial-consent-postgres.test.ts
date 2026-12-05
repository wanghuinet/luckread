import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { acceptTrialTermsPostgres, createTrialTermsPostgres } from './subscription-trial-consent-postgres.js'
import { trialSubscriptionId } from './subscription-trial-contract.js'

const subscriberId = 'user_trial_consent_01'
const creatorId = 'creator_trial_consent_01'
const planId = 'plan_' + 'a'.repeat(64)
const key = 'trial-consent-test-01'
const now = new Date('2026-12-05T12:00:00.000Z')
const nowIso = now.toISOString()
const trialEndsAt = '2026-12-12T12:00:00.000Z'

const marketAdmission = {
  creatorId, merchantId: 'mrc_' + 'a'.repeat(26), marketCode: 'US-CA', productType: 'SUBSCRIPTION',
  admissionId: 'mma_trial_01', admissionVersion: 3, associationVersion: 2, declarationVersion: 1,
  productSellerRole: 'CREATOR', taxCollectionRole: 'PLATFORM_DEEMED_SUPPLIER', taxPolicyVersion: 4,
  taxDecisionRef: 'tax-decision:us-ca:v4', taxCalculationProviderRef: 'tax-provider:approved:v2',
  pspRouteRef: 'psp-route:us-ca', pspRoutePolicyRef: 'psp-policy:us-ca:v3',
  legalPolicyRef: 'jurisdiction:us-ca:subscription:v4', policyHash: 'a'.repeat(64),
  policyDecisionId: 'policy-decision-01', reviewDecisionRef: 'w06:decision:approved:123',
  sellerEstablishmentCountry: 'US', sellerLegalForm: 'LLC', sellerTaxResidenceCountry: 'US',
  providerCapabilityDecisionRefs: [],
}
const buyerMarketEvidence = {
  marketCode: 'US-CA', evidenceType: 'EDGE_GEOLOCATION', evidenceStatus: 'SERVER_RESOLVED', resolvedAt: nowIso,
}

function planRow() {
  return {
    plan_id: planId, owner_id: creatorId, current_version: 3, name: 'Supporter',
    billing_interval: 'MONTHLY', price_minor: 1200, currency: 'USD', trial_period_days: 7, price_mode: 'FIXED',
  }
}

function auditBinding() {
  const fetch = vi.fn(async (request: Request) => {
    const body = await request.json() as Record<string, unknown>
    return Response.json({
      eventId: body.eventId,
      action: 'subscription.trial_terms_issued',
      targetType: 'SubscriptionTrialConsent',
      targetId: body.consentId,
      replayed: false,
    }, { status: 201 })
  })
  return { binding: { fetch } as never, fetch }
}

function poolWith(results: Array<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values })
    return results.shift() ?? { rows: [], rowCount: 0 }
  })
  return { pool: { query, connect: vi.fn() } as unknown as W07WebhookPostgresPool, query, calls }
}

describe('Phase 5A trial terms and explicit consent', () => {
  it('persists an immutable server-priced terms snapshot with the exact first charge', async () => {
    const f = poolWith([
      { rows: [planRow()], rowCount: 1 },
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 1 },
    ])
    const audit = auditBinding()
    const terms = await createTrialTermsPostgres(
      f.pool, subscriberId, { planId, buyerMarketCode: 'US-CA', marketAdmission, buyerMarketEvidence }, key,
      { now: () => now, createId: () => 'b'.repeat(32), W06_GOVERNANCE: audit.binding, requestId: 'req_trial_terms_test', correlationId: 'corr_trial_terms_test' },
    )
    expect(terms).toMatchObject({
      consentId: 'trc_' + 'b'.repeat(32),
      subscriberId, creatorId, planId, buyerMarketCode: 'US-CA', planVersion: 3,
      trialPeriodDays: 7, trialStartsAt: nowIso, trialEndsAt,
      firstChargeAt: trialEndsAt, firstChargeAmountMinor: 1200,
      currency: 'USD', billingInterval: 'MONTHLY',
      automaticConversion: true,
    })
    expect(terms.termsHash).toMatch(/^[a-f0-9]{64}$/)
    expect(f.calls[2]?.sql).toContain('INSERT INTO membership_trial_consent_snapshots')
    expect(f.calls[2]?.sql).toContain('idempotency_key_hash')
    expect(f.calls[2]?.sql).toContain('market_admission_json')
    expect(f.calls[2]?.sql).toContain('buyer_market_evidence_json')
    expect(f.calls[2]?.values).toContain(terms.termsHash)
    expect(f.calls[2]?.values).toContain(JSON.stringify({
      creatorId: marketAdmission.creatorId, merchantId: marketAdmission.merchantId, marketCode: marketAdmission.marketCode,
      productType: marketAdmission.productType, admissionId: marketAdmission.admissionId, productSellerRole: marketAdmission.productSellerRole,
      taxCollectionRole: marketAdmission.taxCollectionRole, taxDecisionRef: marketAdmission.taxDecisionRef,
      taxCalculationProviderRef: marketAdmission.taxCalculationProviderRef, pspRouteRef: marketAdmission.pspRouteRef,
      pspRoutePolicyRef: marketAdmission.pspRoutePolicyRef, legalPolicyRef: marketAdmission.legalPolicyRef,
      policyHash: marketAdmission.policyHash, policyDecisionId: marketAdmission.policyDecisionId,
      reviewDecisionRef: marketAdmission.reviewDecisionRef, sellerEstablishmentCountry: marketAdmission.sellerEstablishmentCountry,
      sellerLegalForm: marketAdmission.sellerLegalForm, sellerTaxResidenceCountry: marketAdmission.sellerTaxResidenceCountry,
      admissionVersion: marketAdmission.admissionVersion, associationVersion: marketAdmission.associationVersion,
      declarationVersion: marketAdmission.declarationVersion, taxPolicyVersion: marketAdmission.taxPolicyVersion,
      providerCapabilityDecisionRefs: marketAdmission.providerCapabilityDecisionRefs,
    }))
    expect(f.calls[2]?.values).toContain(JSON.stringify(buyerMarketEvidence))
    expect(audit.fetch).toHaveBeenCalledTimes(1)
  })

  it('returns the same terms snapshot for a repeated presentation idempotency key', async () => {
    const termsJson = JSON.stringify({ subscriberId, creatorId, planId, buyerMarketCode: 'US-CA', planVersion: 3, trialPeriodDays: 7, marketAdmissionId: marketAdmission.admissionId, marketAdmissionVersion: marketAdmission.admissionVersion, buyerMarketEvidence, presentedAt: nowIso, expiresAt: '2026-12-05T12:05:00.000Z', firstChargeAt: trialEndsAt })
    const f = poolWith([
      { rows: [planRow()], rowCount: 1 },
      { rows: [{ consent_id: 'trc_' + 'b'.repeat(32), terms_hash: 'c'.repeat(64), terms_json: termsJson }], rowCount: 1 },
    ])
    const audit = auditBinding()
    const result = await createTrialTermsPostgres(f.pool, subscriberId, { planId, buyerMarketCode: 'US-CA', marketAdmission, buyerMarketEvidence }, key, { now: () => now, W06_GOVERNANCE: audit.binding, requestId: 'req_trial_terms_replay', correlationId: 'corr_trial_terms_replay' })
    expect(result).toMatchObject({ consentId: 'trc_' + 'b'.repeat(32), termsHash: 'c'.repeat(64), planId, replayed: true })
    expect(f.calls).toHaveLength(2)
    expect(audit.fetch).toHaveBeenCalledTimes(1)
  })

  it('records explicit auto-conversion consent only for the matching live terms hash and plan version', async () => {
    const consentId = 'trc_' + 'b'.repeat(32)
    const f = poolWith([
      { rows: [], rowCount: 0 },
      { rows: [{
        consent_id: consentId, plan_id: planId, buyer_market_code: 'US-CA', plan_version: 3,
        trial_started_at: nowIso, trial_ends_at: trialEndsAt, terms_hash: 'c'.repeat(64),
      }], rowCount: 1 },
      { rows: [{ acceptance_id: 'tca_' + 'd'.repeat(32) }], rowCount: 1 },
    ])
    const result = await acceptTrialTermsPostgres(f.pool, subscriberId, {
      planId, consentId, termsHash: 'c'.repeat(64), acceptAutoConversion: true,
    }, key, { now: () => now })
    const expectedSubscriptionId = await trialSubscriptionId(subscriberId, key)
    expect(result).toMatchObject({
      acceptanceId: 'tca_' + 'd'.repeat(32), subscriptionId: expectedSubscriptionId,
      w06AuditEventId: 'evt_subscription_trial_started_' + expectedSubscriptionId,
      consentId, planId, buyerMarketCode: 'US-CA', planVersion: 3, trialStartedAt: nowIso, trialEndsAt, replayed: false,
    })
    expect(f.calls[1]?.sql).toContain('p.current_version = s.plan_version')
    expect(f.calls[2]?.sql).toContain('w06_audit_event_id')
    expect(f.calls[1]?.sql).toContain('s.expires_at > $5::timestamptz')
    expect(f.calls[2]?.sql).toContain('INSERT INTO membership_trial_consent_acceptances')
  })

  it('rejects stale terms, a changed plan version, or an expired disclosure', async () => {
    const f = poolWith([
      { rows: [], rowCount: 0 },
      { rows: [], rowCount: 0 },
    ])
    await expect(acceptTrialTermsPostgres(f.pool, subscriberId, {
      planId, consentId: 'trc_' + 'b'.repeat(32), termsHash: 'c'.repeat(64), acceptAutoConversion: true,
    }, key, { now: () => now })).rejects.toMatchObject({ code: 'CONFLICT', status: 409 })
    expect(f.calls[1]?.sql).toContain('p.current_version = s.plan_version')
  })

  it('rejects missing explicit automatic-conversion acceptance', async () => {
    const f = poolWith([])
    await expect(acceptTrialTermsPostgres(f.pool, subscriberId, {
      planId, consentId: 'trc_' + 'b'.repeat(32), termsHash: 'c'.repeat(64), acceptAutoConversion: false,
    }, key, { now: () => now })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 400 })
    expect(f.query).not.toHaveBeenCalled()
  })
})
