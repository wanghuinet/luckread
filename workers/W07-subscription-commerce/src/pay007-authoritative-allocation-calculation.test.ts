import { describe, expect, it } from 'vitest'
import { calculatePay007Allocation, type Pay007CalculationCommand } from './pay007-authoritative-allocation-calculation.js'
import { validateRevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const active = '2026-01-01T00:00:00.000Z'
const command = (): Pay007CalculationCommand => ({
  allocationId: 'alloc-001', sourceType: 'ORDER', sourceId: 'order-001',
  sourceReference: 'order:order-001', payableBaseMinor: '10001', currency: 'USD',
  allocationVersion: 'allocation-v1', calculationVersion: 'calc-v1',
  agreementVersion: 'agreement-v1', licenseVersion: 'license-v1', licenseAgreementVersion: 'license-agreement-v1', pricingVersion: 'price-v1',
  royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1',
  reportingPeriod: 'MONTHLY', calculatedAt: '2026-06-01T00:00:00.000Z',
  requestedScope: { territory: 'US', channel: 'WEB', workType: 'ARTICLE' },
  creatorId: 'creator-1',
  authority: {
    creatorId: 'creator-1',
    representation: { status: 'ACTIVE', creatorId: 'creator-1', mcnId: 'mcn-1',
      agreementVersion: 'agreement-v1', effectiveFrom: active, effectiveTo: null, evidenceRef: 'contract:evidence-1' },
    ip: { ipId: 'ip-1', state: 'ACTIVE', owners: [
      { beneficiaryId: 'creator-1', state: 'ACTIVE', effectiveFrom: active, effectiveTo: null, evidenceRef: 'ownership:evidence-1' },
    ] },
    license: { licenseId: 'license-1', state: 'ACTIVE', version: 'license-v1', agreementVersion: 'license-agreement-v1',
      effectiveFrom: active, effectiveTo: null, territory: 'US', channel: 'WEB',
      workType: 'ARTICLE', evidenceRef: 'license:evidence-1' },
    disputeOpen: false,
    allocationRules: [
      { ruleId: 'creator-share', ruleVersion: 1, agreementVersion: 'license-agreement-v1', beneficiaryId: 'creator-1', kind: 'ROYALTY', basis: 'NET_SALES',
        shareBps: 7000, effectiveFrom: active, effectiveTo: null, evidenceRef: 'rule:evidence-1' },
      { ruleId: 'mcn-commission', ruleVersion: 1, agreementVersion: 'license-agreement-v1', beneficiaryId: 'mcn-1', kind: 'COMMISSION', basis: 'NET_SALES',
        shareBps: 2000, effectiveFrom: active, effectiveTo: null, evidenceRef: 'rule:evidence-2' },
    ],
  },
})

describe('calculatePay007Allocation', () => {
  it('creates a traceable integer-minor-unit snapshot with explicit retained balance', () => {
    const snapshot = calculatePay007Allocation(command())
    expect(snapshot.allocations.map(x => x.amountMinor)).toEqual(['7000', '2000'])
    expect(snapshot.retainedAmounts[0]?.amountMinor).toBe('1001')
    expect(validateRevenueAllocationSnapshot(snapshot).valid).toBe(true)
  })

  it('supports creator-owned IP without an MCN representation and preserves distinct license agreement versions', () => {
    const input = command()
    const selfOwned = { ...input, agreementVersion: 'SELF', authority: {
      ...input.authority, representation: null,
      allocationRules: [input.authority.allocationRules[0]!],
    } }
    const snapshot = calculatePay007Allocation(selfOwned)
    expect(snapshot.agreementVersion).toBe('SELF')
    expect(snapshot.basisSnapshot).toMatchObject({
      representationEvidenceRef: null,
      representationAgreementVersion: null,
      licenseAgreementVersion: 'license-agreement-v1',
    })
    expect(snapshot.allocations).toHaveLength(1)
  })

  it('rejects allocation rules from another agreement version or unsupported basis', () => {
    const input = command()
    const mismatched = { ...input, authority: { ...input.authority, allocationRules: [
      { ...input.authority.allocationRules[0]!, agreementVersion: 'older-agreement' },
    ] } }
    expect(() => calculatePay007Allocation(mismatched)).toThrowError(
      expect.objectContaining({ code: 'ALLOCATION_RULE_AGREEMENT_MISMATCH' }),
    )
    const unsupported = { ...input, authority: { ...input.authority, allocationRules: [
      { ...input.authority.allocationRules[0]!, basis: 'GROSS_SALES' },
    ] } }
    expect(() => calculatePay007Allocation(unsupported)).toThrowError(
      expect.objectContaining({ code: 'ALLOCATION_RULE_BASIS_UNSUPPORTED' }),
    )
  })

  it('rejects expired and terminated MCN representation', () => {
    const input = command()
    const expired = { ...input, authority: { ...input.authority, representation: {
      ...input.authority.representation, effectiveTo: '2026-05-01T00:00:00.000Z',
    } } }
    expect(() => calculatePay007Allocation(expired)).toThrowError(
      expect.objectContaining({ code: 'REPRESENTATION_NOT_EFFECTIVE' }),
    )
    const terminated = { ...input, authority: { ...input.authority, representation: {
      ...input.authority.representation, status: 'TERMINATED' as const,
    } } }
    expect(() => calculatePay007Allocation(terminated)).toThrowError(
      expect.objectContaining({ code: 'REPRESENTATION_NOT_EFFECTIVE' }),
    )
  })

  it('rejects expired licenses and scope mismatches', () => {
    const input = command()
    const expired = { ...input, authority: { ...input.authority, license: {
      ...input.authority.license, effectiveTo: '2026-05-01T00:00:00.000Z',
    } } }
    expect(() => calculatePay007Allocation(expired)).toThrowError(
      expect.objectContaining({ code: 'LICENSE_NOT_EFFECTIVE' }),
    )
    const wrongScope = { ...input, requestedScope: { ...input.requestedScope, territory: 'JP' } }
    expect(() => calculatePay007Allocation(wrongScope)).toThrowError(
      expect.objectContaining({ code: 'LICENSE_SCOPE_MISMATCH' }),
    )
  })

  it('accepts a country-level license for a covered sub-jurisdiction', () => {
    const input = command()
    const covered = { ...input, requestedScope: { ...input.requestedScope, territory: 'US-CA' } }
    expect(calculatePay007Allocation(covered).basisSnapshot.scope).toContain(':US-CA:')
  })

  it('accepts a worldwide license for a country and rejects an unrelated territory', () => {
    const input = command()
    const worldwide = { ...input, authority: { ...input.authority, license: {
      ...input.authority.license, territory: 'WORLDWIDE',
    } } }
    expect(calculatePay007Allocation(worldwide).basisSnapshot.scope).toContain(':US:')
    const unrelated = { ...input, requestedScope: { ...input.requestedScope, territory: 'CA' } }
    expect(() => calculatePay007Allocation(unrelated)).toThrowError(
      expect.objectContaining({ code: 'LICENSE_SCOPE_MISMATCH' }),
    )
  })

  it('blocks disputed IP and unauthorized beneficiaries', () => {
    const input = command()
    const disputed = { ...input, authority: { ...input.authority, disputeOpen: true } }
    expect(() => calculatePay007Allocation(disputed)).toThrowError(
      expect.objectContaining({ code: 'IP_NOT_COMMERCIALLY_CLEAR' }),
    )
    const unauthorized = { ...input, authority: { ...input.authority, allocationRules: [
      { ...input.authority.allocationRules[0]!, beneficiaryId: 'unrelated-party' },
    ] } }
    expect(() => calculatePay007Allocation(unauthorized)).toThrowError(
      expect.objectContaining({ code: 'ALLOCATION_BENEFICIARY_UNAUTHORIZED' }),
    )
  })

  it('requires the attributed creator to be an effective IP owner', () => {
    const input = command()
    const notOwner = { ...input, authority: { ...input.authority, ip: { ...input.authority.ip, owners: [
      { beneficiaryId: 'another-owner', state: 'ACTIVE' as const, effectiveFrom: active, effectiveTo: null,
        evidenceRef: 'ownership:evidence-2' },
    ] } } }
    expect(() => calculatePay007Allocation(notOwner)).toThrowError(
      expect.objectContaining({ code: 'IP_OWNER_NOT_EFFECTIVE' }),
    )
  })

  it('rejects source references that do not identify the declared source event', () => {
    const input = command()
    expect(() => calculatePay007Allocation({ ...input, sourceReference: 'payment:order-001' })).toThrowError(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    )
  })

  it('rejects over-allocated rules and duplicate rule ids', () => {
    const input = command()
    const over = { ...input, authority: { ...input.authority, allocationRules: [
      ...input.authority.allocationRules,
      { ...input.authority.allocationRules[0]!, ruleId: 'extra', shareBps: 2000 },
    ] } }
    expect(() => calculatePay007Allocation(over)).toThrowError(
      expect.objectContaining({ code: 'ALLOCATION_RULE_TOTAL_EXCEEDED' }),
    )
    const duplicate = { ...input, authority: { ...input.authority, allocationRules: [
      ...input.authority.allocationRules, input.authority.allocationRules[0]!,
    ] } }
    expect(() => calculatePay007Allocation(duplicate)).toThrowError(
      expect.objectContaining({ code: 'ALLOCATION_RULE_DUPLICATE' }),
    )
  })

  it('creates a distinct adjustment snapshot without mutating the original on refund', () => {
    const original = calculatePay007Allocation(command())
    const adjusted = calculatePay007Allocation({ ...command(), allocationId: 'alloc-refund-1',
      sourceType: 'PAYMENT', sourceId: 'refund-001', sourceReference: 'payment:refund-001',
      payableBaseMinor: '5000' })
    expect(original.payableBaseMinor).toBe('10001')
    expect(adjusted.payableBaseMinor).toBe('5000')
    expect(adjusted.settlementCalculationId).not.toBe(original.settlementCalculationId)
  })
})
