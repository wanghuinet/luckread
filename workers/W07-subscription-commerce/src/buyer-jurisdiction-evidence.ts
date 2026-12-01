export type BuyerAddressEvidenceStatus =
  | 'DECLARED_UNVERIFIED'
  | 'VERIFICATION_PENDING'
  | 'VERIFIED_DOCUMENT'
  | 'VERIFIED_NON_DOCUMENT'
  | 'REJECTED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'MANUAL_REVIEW'

export type BuyerAddressEvidenceMethod = 'DOCUMENT_POA' | 'NON_DOCUMENT_RESIDENCY'

export type NormalizedBuyerAddressProviderResult = Readonly<{
  provider: 'SUMSUB'
  providerApplicantRef: string
  providerCheckRef: string
  providerEventRef: string
  providerEventCreatedAt: string
  externalUserId: string
  signatureVerified: boolean
  sandboxMode: boolean
  eventType: 'applicantReviewed'
  reviewAnswer: 'GREEN' | 'RED'
  evidenceMethod: BuyerAddressEvidenceMethod
  verifiedCountryCode: string
  expiresAt: string | null
}>

export type TrustedBuyerAddressEvidence = Readonly<{
  provider: 'SUMSUB'
  providerApplicantRef: string
  providerCheckRef: string
  providerEventRef: string
  providerEventCreatedAt: string
  evidenceMethod: BuyerAddressEvidenceMethod
  status: 'VERIFIED_DOCUMENT' | 'VERIFIED_NON_DOCUMENT'
  countryCode: string
  expiresAt: string | null
}>

export type BuyerAddressEvidenceCandidate = Readonly<{
  status: BuyerAddressEvidenceStatus
  countryCode: string | null
  verifiedAt: string | null
  expiresAt: string | null
}>

const COUNTRY_CODE = /^[A-Z]{2}$/

function validTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value))
}

/**
 * Normalize only a provider result already authenticated by the webhook adapter.
 * A GREEN ID-only/KYC result is not proof of address or residency.
 */
export function normalizeBuyerAddressProviderResult(
  input: NormalizedBuyerAddressProviderResult,
  expectedBuyerUserId: string,
): TrustedBuyerAddressEvidence | null {
  if (
    input.signatureVerified !== true ||
    input.sandboxMode !== false ||
    input.eventType !== 'applicantReviewed' ||
    input.reviewAnswer !== 'GREEN' ||
    input.externalUserId !== expectedBuyerUserId ||
    !input.providerApplicantRef ||
    !input.providerCheckRef ||
    !input.providerEventRef ||
    !validTimestamp(input.providerEventCreatedAt) ||
    !COUNTRY_CODE.test(input.verifiedCountryCode)
  ) return null

  if (input.expiresAt !== null && !validTimestamp(input.expiresAt)) return null

  return {
    provider: 'SUMSUB',
    providerApplicantRef: input.providerApplicantRef,
    providerCheckRef: input.providerCheckRef,
    providerEventRef: input.providerEventRef,
    providerEventCreatedAt: input.providerEventCreatedAt,
    evidenceMethod: input.evidenceMethod,
    status: input.evidenceMethod === 'DOCUMENT_POA' ? 'VERIFIED_DOCUMENT' : 'VERIFIED_NON_DOCUMENT',
    countryCode: input.verifiedCountryCode,
    expiresAt: input.expiresAt,
  }
}

/**
 * Resolve only current independently verified evidence. Conflicting current
 * countries require manual review; declared, pending, rejected, or revoked
 * evidence never becomes a market decision.
 */
export function resolveBuyerAddressEvidence(
  candidates: readonly BuyerAddressEvidenceCandidate[],
  now: Date,
): Readonly<{ status: 'VERIFIED'; countryCode: string } | { status: 'MANUAL_REVIEW' | 'UNVERIFIED' }> {
  const valid = candidates.filter((candidate) => {
    if (candidate.status !== 'VERIFIED_DOCUMENT' && candidate.status !== 'VERIFIED_NON_DOCUMENT') return false
    if (!candidate.countryCode || !COUNTRY_CODE.test(candidate.countryCode)) return false
    if (!candidate.verifiedAt || !validTimestamp(candidate.verifiedAt)) return false
    if (Date.parse(candidate.verifiedAt) > now.getTime()) return false
    if (candidate.expiresAt !== null && (!validTimestamp(candidate.expiresAt) || Date.parse(candidate.expiresAt) <= now.getTime())) return false
    return true
  })

  const countries = new Set(valid.map((candidate) => candidate.countryCode))
  if (countries.size > 1) return { status: 'MANUAL_REVIEW' }
  if (countries.size === 0) return { status: 'UNVERIFIED' }
  return { status: 'VERIFIED', countryCode: [...countries][0]! }
}
