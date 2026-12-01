import { describe, expect, it } from 'vitest'
import {
  normalizeBuyerAddressProviderResult,
  resolveBuyerAddressEvidence,
  type NormalizedBuyerAddressProviderResult,
} from './buyer-jurisdiction-evidence.js'

const providerResult: NormalizedBuyerAddressProviderResult = {
  provider: 'SUMSUB',
  providerApplicantRef: 'applicant-123',
  providerCheckRef: 'poa-check-123',
  providerEventRef: 'event-123',
  providerEventCreatedAt: '2026-12-01T10:00:00.000Z',
  externalUserId: 'user-123',
  signatureVerified: true,
  sandboxMode: false,
  eventType: 'applicantReviewed',
  reviewAnswer: 'GREEN',
  evidenceMethod: 'DOCUMENT_POA',
  verifiedCountryCode: 'SG',
  expiresAt: '2027-03-01T00:00:00.000Z',
}

describe('buyer jurisdiction evidence normalization', () => {
  it('accepts a production PoA result bound to the authenticated buyer', () => {
    expect(normalizeBuyerAddressProviderResult(providerResult, 'user-123')).toMatchObject({
      status: 'VERIFIED_DOCUMENT',
      countryCode: 'SG',
      providerCheckRef: 'poa-check-123',
    })
  })

  it.each([
    [{ ...providerResult, signatureVerified: false }, 'user-123'],
    [{ ...providerResult, sandboxMode: true }, 'user-123'],
    [{ ...providerResult, reviewAnswer: 'RED' }, 'user-123'],
    [{ ...providerResult, eventType: 'applicantPending' }, 'user-123'],
    [{ ...providerResult, externalUserId: 'another-user' }, 'user-123'],
    [{ ...providerResult, evidenceMethod: 'DOCUMENT_POA', verifiedCountryCode: 'SG' }, 'different-user'],
    [{ ...providerResult, verifiedCountryCode: 'sg' }, 'user-123'],
    [{ ...providerResult, providerCheckRef: '' }, 'user-123'],
    [{ ...providerResult, providerEventCreatedAt: 'not-a-date' }, 'user-123'],
  ] as const)('rejects untrusted or incomplete provider results', (input, buyerId) => {
    expect(normalizeBuyerAddressProviderResult(input as NormalizedBuyerAddressProviderResult, buyerId)).toBeNull()
  })

  it('distinguishes non-document residency evidence from document PoA', () => {
    expect(normalizeBuyerAddressProviderResult({
      ...providerResult,
      evidenceMethod: 'NON_DOCUMENT_RESIDENCY',
    }, 'user-123')).toMatchObject({ status: 'VERIFIED_NON_DOCUMENT', countryCode: 'SG' })
  })
})

describe('buyer jurisdiction evidence resolution', () => {
  const now = new Date('2026-12-02T00:00:00.000Z')

  it('resolves a single current verified country', () => {
    expect(resolveBuyerAddressEvidence([{
      status: 'VERIFIED_DOCUMENT',
      countryCode: 'SG',
      verifiedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2027-01-01T00:00:00.000Z',
    }], now)).toEqual({ status: 'VERIFIED', countryCode: 'SG' })
  })

  it('fails closed on conflicting verified countries', () => {
    expect(resolveBuyerAddressEvidence([
      { status: 'VERIFIED_DOCUMENT', countryCode: 'SG', verifiedAt: '2026-12-01T00:00:00.000Z', expiresAt: null },
      { status: 'VERIFIED_NON_DOCUMENT', countryCode: 'US', verifiedAt: '2026-12-01T00:00:00.000Z', expiresAt: null },
    ], now)).toEqual({ status: 'MANUAL_REVIEW' })
  })

  it('does not promote declared, pending, rejected, revoked, or expired evidence', () => {
    expect(resolveBuyerAddressEvidence([
      { status: 'DECLARED_UNVERIFIED', countryCode: 'SG', verifiedAt: null, expiresAt: null },
      { status: 'VERIFICATION_PENDING', countryCode: 'SG', verifiedAt: null, expiresAt: null },
      { status: 'REJECTED', countryCode: 'SG', verifiedAt: '2026-12-01T00:00:00.000Z', expiresAt: null },
      { status: 'REVOKED', countryCode: 'SG', verifiedAt: '2026-12-01T00:00:00.000Z', expiresAt: null },
      { status: 'VERIFIED_DOCUMENT', countryCode: 'SG', verifiedAt: '2026-11-01T00:00:00.000Z', expiresAt: '2026-12-01T00:00:00.000Z' },
    ], now)).toEqual({ status: 'UNVERIFIED' })
  })

  it('fails closed when evidence was verified in the future', () => {
    expect(resolveBuyerAddressEvidence([
      { status: 'VERIFIED_DOCUMENT', countryCode: 'SG', verifiedAt: '2026-12-03T00:00:00.000Z', expiresAt: null },
    ], now)).toEqual({ status: 'UNVERIFIED' })
  })
})
