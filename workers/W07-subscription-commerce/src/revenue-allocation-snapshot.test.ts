import { describe, expect, it } from 'vitest'
import { validateRevenueAllocationSnapshot, type RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const snapshot: RevenueAllocationSnapshot = {
  allocationVersion: 'alloc-v7',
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
      allocationVersion: 'alloc-large',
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
    if (!result.valid) {
      expect(result.issues).toContain('RETAINED_AMOUNT_INVALID')
      expect(result.issues).toContain('RETAINED_CURRENCY_MISMATCH')
    }
  })

  it('rejects retained amounts without a reason or source reference', () => {
    const result = validateRevenueAllocationSnapshot({
      ...snapshot,
      retainedAmounts: [{ amountMinor: '1000', currency: 'USD', reason: '', sourceReference: '' }],
    })
    expect(result).toMatchObject({ valid: false })
    if (!result.valid) expect(result.issues).toContain('RETAINED_AMOUNT_INVALID')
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
