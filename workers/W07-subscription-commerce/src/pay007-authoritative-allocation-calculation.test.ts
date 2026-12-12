import { describe, expect, it } from 'vitest'
import { calculatePay007Allocation, type Pay007CalculationCommand } from './pay007-authoritative-allocation-calculation.js'
import { validateRevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const active = '2026-01-01T00:00:00.000Z'
const command = (): Pay007CalculationCommand => ({
  allocationId: 'alloc-001', sourceType: 'ORDER', sourceId: 'order-001',
  sourceReference: 'order:order-001', payableBaseMinor: '10001', currency: 'USD',
  allocationVersion: 'allocation-v1', calculationVersion: 'calc-v1',
  agreementVersion: 'agreement-v1', licenseVersion: 'license-v1', pricingVersion: 'price-v1',
  royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1',
  reportingPeriod: 'MONTHLY', calculatedAt: '2026-06-01T00:00:00.000Z',
  requestedScope: { territory: 'US', channel: 'WEB', workType: 'ARTICLE' },
  creatorId: 'creator-1',
  authority: {
    representation: { status: 'ACTIVE', creatorId: 'creator-1', mcnId: 'mcn-1',
      agreementVersion: 'agreement-v1', effectiveFrom: active, effectiveTo: null, evidenceRef: 'contract:evidence-1' },
    ip: { ipId: 'ip-1', state: 'ACTIVE', owners: [
      { beneficiaryId: 'creator-1', state: 'ACTIVE', effectiveFrom: active, effectiveTo: null, evidenceRef: 'ownership:evidence-1' },
    ] },
    license: { licenseId: 'license-1', state: 'ACTIVE', version: 'license-v1',
      effectiveFrom: active, effectiveTo: null, territory: 'US', channel: 'WEB',
      workType: 'ARTICLE', evidenceRef: 'license:evidence-1' },
    disputeOpen: false,
    allocationRules: [
      { ruleId: 'creator-share', beneficiaryId: 'creator-1', kind: 'ROYALTY', basis: 'NET_SALES',
        shareBps: 7000, effectiveFrom: active, effectiveTo: null, evidenceRef: 'rule:evidence-1' },
      { ruleId: 'mcn-commission', beneficiaryId: 'mcn-1', kind: 'COMMISSION', basis: 'NET_SALES',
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
      sourceType: 'PAYMENT', sourceId: 'refund-001', sourceReference: 'refund:refund-001',
      payableBaseMinor: '5000' })
    expect(original.payableBaseMinor).toBe('10001')
    expect(adjusted.payableBaseMinor).toBe('5000')
    expect(adjusted.settlementCalculationId).not.toBe(original.settlementCalculationId)
  })
})
