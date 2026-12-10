import { describe, expect, it } from 'vitest'
import { validateRevenueAllocationSnapshot, type RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const snapshot: RevenueAllocationSnapshot = {
  settlementCalculationId: 'settlement-calculation-001',
  allocationVersion: 'alloc-v7',
  calculationVersion: 'calc-v3',
  agreementVersion: 'agreement-v2',
  licenseVersion: 'license-v1',
  pricingVersion: 'pricing-v4',
  royaltyRuleVersion: 'royalty-v2',
  commissionRuleVersion: 'commission-v3',
  reportingPeriod: 'MONTHLY',
  basisSnapshot: { basis: 'ORDER', scope: 'order:ord_001', sourceReference: 'order:ord_001' },
  rateSnapshot: { royaltyRuleVersion: 'royalty-v2', commissionRuleVersion: 'commission-v3', creator: '70/100', mcn: '20/100' },
  participantsSnapshot: [
    { partyRef: 'creator_001', shareType: 'PERCENTAGE', shareRate: '70/100', basis: 'Net payable base', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null },
    { partyRef: 'org_mcn_001', shareType: 'PERCENTAGE', shareRate: '20/100', basis: 'Net payable base', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null },
  ],
  calculatedAt: '2026-12-10T00:00:00Z',
  currency: 'USD',
  payableBaseMinor: '10000',
  allocations: [
    {
      allocationId: 'alloc_creator_001',
      allocationVersion: 'alloc-v7',
      beneficiaryId: 'creator_001',
      ruleId: 'creator-contract-v3',
      amountMinor: '7000',
      currency: 'USD',
      reason: 'Creator contractual share',
      sourceReference: 'order:ord_001',
    },
    {
      allocationId: 'alloc_mcn_001',
      allocationVersion: 'alloc-v7',
      beneficiaryId: 'org_mcn_001',
      basis: 'MCN agreement share',
      amountMinor: '2000',
      currency: 'USD',
      reason: 'MCN contractual share',
      sourceReference: 'order:ord_001',
    },
  ],
  retainedAmounts: [
    {
      amountMinor: '1000',
      currency: 'USD',
      reason: 'Explicit platform reserve',
      sourceReference: 'settlement:set_001',
    },
  ],
}

describe('versioned revenue allocation snapshot validation', () => {
  it('accepts creator, MCN and explicit retained amounts that conserve the payable base', () => {
    expect(validateRevenueAllocationSnapshot(snapshot)).toEqual({
      valid: true,
      allocationVersion: 'alloc-v7',
      currency: 'USD',
      allocatedMinor: '9000',
      retainedMinor: '1000',
      payableBaseMinor: '10000',
    })
  })

  it('rejects allocations that do not reconcile to the payable base', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      retainedAmounts: [],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('ALLOCATION_TOTAL_MISMATCH')
  })

  it('rejects a line from a different allocation version', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      allocations: snapshot.allocations.map((line, index) =>
        index === 1 ? { ...line, allocationVersion: 'alloc-v6' } : line,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('ALLOCATION_VERSION_MISMATCH')
  })

  it('rejects duplicate allocation identities', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      allocations: [snapshot.allocations[0], { ...snapshot.allocations[1], allocationId: snapshot.allocations[0].allocationId }],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('ALLOCATION_ID_DUPLICATE')
  })

  it('rejects currency drift between the snapshot and a beneficiary allocation', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      allocations: snapshot.allocations.map((line, index) =>
        index === 0 ? { ...line, currency: 'EUR' } : line,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('ALLOCATION_CURRENCY_MISMATCH')
  })

  it('rejects non-integer, negative and zero allocation amounts', () => {
    for (const amountMinor of ['1.5', '-1', '0', 1, null]) {
      const result = validateRevenueAllocationSnapshot({
        ...snapshot,
        allocations: [{ ...snapshot.allocations[0], amountMinor }],
        retainedAmounts: [],
        payableBaseMinor: '1',
      })
      expect(result).toMatchObject({ valid: false })
      if (!result.valid) expect(result.issues).toContain('ALLOCATION_LINE_INVALID')
    }
  })

  it('uses exact decimal-string arithmetic beyond JavaScript safe integer range', () => {
    const large: RevenueAllocationSnapshot = {
      settlementCalculationId: 'settlement-calculation-large',
      allocationVersion: 'alloc-large',
      calculationVersion: 'calc-large',
      agreementVersion: 'agreement-large',
      licenseVersion: 'license-large',
      pricingVersion: 'pricing-large',
      royaltyRuleVersion: 'royalty-large',
      commissionRuleVersion: 'commission-large',
      reportingPeriod: 'CUSTOM',
      basisSnapshot: { basis: 'ORDER', scope: 'order:ord_large', sourceReference: 'order:ord_large' },
      rateSnapshot: { royaltyRuleVersion: 'royalty-large', commissionRuleVersion: 'commission-large', creator: '100/100' },
      participantsSnapshot: [{
        partyRef: 'creator_large',
        shareType: 'PERCENTAGE',
        shareRate: '100/100',
        basis: 'Net payable base',
        effectiveFrom: '2026-01-01T00:00:00Z',
        effectiveTo: null,
      }],
      calculatedAt: '2026-12-10T00:00:00Z',
      currency: 'JPY',
      payableBaseMinor: '900719925474099312345',
      allocations: [{
        allocationId: 'alloc-large-001',
        allocationVersion: 'alloc-large',
        beneficiaryId: 'creator_large',
        ruleId: 'creator-contract-v1',
        amountMinor: '900719925474099312345',
        currency: 'JPY',
        reason: 'Creator share',
        sourceReference: 'order:ord_large',
      }],
      retainedAmounts: [],
    }
    expect(validateRevenueAllocationSnapshot(large)).toMatchObject({
      valid: true,
      allocatedMinor: '900719925474099312345',
      payableBaseMinor: '900719925474099312345',
    })
  })

  it('requires every retained amount to be explicit and in the snapshot currency', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      retainedAmounts: [{ amountMinor: '1000', currency: 'EUR', reason: 'Explicit reserve', sourceReference: 'settlement:set_001' }],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('RETAINED_CURRENCY_MISMATCH')
  })

  it('rejects retained amounts without a reason or source reference', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      retainedAmounts: [{ amountMinor: '1000', currency: 'USD', reason: '', sourceReference: '' }],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('RETAINED_AMOUNT_INVALID')
  })


  it('requires complete settlement calculation version snapshots', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      agreementVersion: '',
      licenseVersion: '',
      pricingVersion: '',
      calculatedAt: 'not-a-timestamp',
      basisSnapshot: null,
      rateSnapshot: [],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) {
      expect(result.issues).toContain('AGREEMENT_VERSION_INVALID')
      expect(result.issues).toContain('LICENSE_VERSION_INVALID')
      expect(result.issues).toContain('PRICING_VERSION_INVALID')
      expect(result.issues).toContain('CALCULATED_AT_INVALID')
      expect(result.issues).toContain('BASIS_SNAPSHOT_INVALID')
      expect(result.issues).toContain('RATE_SNAPSHOT_INVALID')
    }
  })

  it('requires each allocation beneficiary to exist in the participant snapshot', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      participantsSnapshot: snapshot.participantsSnapshot.filter(p => p.partyRef !== 'org_mcn_001'),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('PARTICIPANT_REFERENCE_MISSING')
  })

  it('rejects invalid or inverted participant effective dates', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      participantsSnapshot: snapshot.participantsSnapshot.map((p, index) =>
        index === 0 ? { ...p, effectiveFrom: '2027-01-01T00:00:00Z', effectiveTo: '2026-01-01T00:00:00Z' } : p,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('PARTICIPANT_EFFECTIVE_RANGE_INVALID')
  })


  it('requires a stable settlement calculation identity', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      settlementCalculationId: '',
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('SETTLEMENT_CALCULATION_ID_INVALID')
  })

  it('accepts a fixed-amount participant snapshot with matching currency', () => {
    const fixedAmountSnapshot: RevenueAllocationSnapshot = {
      ...snapshot,
      participantsSnapshot: [{
        partyRef: 'creator_001',
        shareType: 'FIXED_AMOUNT',
        fixedAmount: { amountMinor: '7000', currency: 'USD' },
        basis: 'Contractual fixed fee',
        effectiveFrom: '2026-01-01T00:00:00Z',
        effectiveTo: null,
      }],
      allocations: [{
        ...snapshot.allocations[0],
        beneficiaryId: 'creator_001',
        amountMinor: '10000',
      }],
      retainedAmounts: [],
      payableBaseMinor: '10000',
    }
    expect(validateRevenueAllocationSnapshot(fixedAmountSnapshot)).toMatchObject({
      valid: true,
      allocatedMinor: '10000',
    })
  })


  it('rejects a participant that supplies both a rate and a fixed amount', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      participantsSnapshot: snapshot.participantsSnapshot.map((p, index) =>
        index === 0 ? { ...p, fixedAmount: { amountMinor: '7000', currency: 'USD' } } : p,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('PARTICIPANT_SNAPSHOT_INVALID')
  })


  it('rejects a malformed fixed amount even when a rate is also supplied', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      participantsSnapshot: snapshot.participantsSnapshot.map((p, index) =>
        index === 0 ? { ...p, fixedAmount: { amountMinor: '-1', currency: 'USD' } } : p,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('PARTICIPANT_SNAPSHOT_INVALID')
  })

  it('rejects empty basis and rate snapshots', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      basisSnapshot: {},
      rateSnapshot: {},
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) {
      expect(result.issues).toContain('BASIS_SNAPSHOT_INVALID')
      expect(result.issues).toContain('RATE_SNAPSHOT_INVALID')
    }
  })


  it('rejects impossible calendar dates and out-of-range clock times', () => {
    const invalidDates = [
      '2026-02-30T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-01-01T24:00:00Z',
      '2026-01-01T00:60:00Z',
    ]
    for (const calculatedAt of invalidDates) {
      const result = validateRevenueAllocationSnapshot({ ...snapshot, calculatedAt })
      expect(result).toMatchObject({ valid: false })
      if (!result.valid) expect(result.issues).toContain('CALCULATED_AT_INVALID')
    }
  })

  it('rejects impossible participant effective dates', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      participantsSnapshot: snapshot.participantsSnapshot.map((p, index) =>
        index === 0 ? { ...p, effectiveFrom: '2026-02-30T00:00:00Z' } : p,
      ),
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('PARTICIPANT_SNAPSHOT_INVALID')
  })


  it('requires a traceable settlement basis and explicit scope', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      basisSnapshot: { basis: 'ORDER', scope: '', sourceReference: '' },
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('BASIS_SNAPSHOT_INVALID')
  })


  it('requires royalty and commission rule versions to match the immutable rate snapshot', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      rateSnapshot: {
        ...snapshot.rateSnapshot,
        royaltyRuleVersion: 'royalty-v1',
      },
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('RATE_SNAPSHOT_INVALID')
  })

  it('rejects missing royalty or commission rule versions', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      royaltyRuleVersion: '',
      commissionRuleVersion: '',
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) {
      expect(result.issues).toContain('ROYALTY_RULE_VERSION_INVALID')
      expect(result.issues).toContain('COMMISSION_RULE_VERSION_INVALID')
    }
  })


  it('rejects settlement basis values outside the contract vocabulary', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      basisSnapshot: { basis: 'NET_SETTLEMENT', scope: 'order:ord_001', sourceReference: 'order:ord_001' },
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('BASIS_SNAPSHOT_INVALID')
  })

  it('rejects malformed snapshot envelopes without throwing', () => {
    expect(validateRevenueAllocationSnapshot(null)).toEqual({
      valid: false,
      issues: ['SNAPSHOT_INVALID'],
    })
  })
  it('requires an authoritative rule/basis and a source reference for every beneficiary share', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      allocations: [{
        ...snapshot.allocations[0],
        ruleId: '',
        basis: '',
        sourceReference: '',
      }, snapshot.allocations[1]],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('ALLOCATION_LINE_INVALID')
  })

  it('fails closed when explicit retained/reserve records are omitted', () => {
    const { retainedAmounts: _retainedAmounts, ...incomplete } = snapshot
    const result = validateRevenueAllocationSnapshot(incomplete)
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('RETAINED_AMOUNTS_INVALID')
  })

})
