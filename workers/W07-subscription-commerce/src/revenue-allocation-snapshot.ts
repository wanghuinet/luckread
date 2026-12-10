export type RevenueAllocationLine = Readonly<{
  allocationId: string
  allocationVersion: string
  beneficiaryId: string
  ruleId?: string
  basis?: string
  amountMinor: string
  currency: string
  reason: string
  sourceReference: string
}>

export type RevenueRetainedAmount = Readonly<{
  amountMinor: string
  currency: string
  reason: string
  sourceReference: string
}>

export type RevenueAllocationSnapshot = Readonly<{
  allocationVersion: string
  currency: string
  payableBaseMinor: string
  allocations: readonly RevenueAllocationLine[]
  retainedAmounts: readonly RevenueRetainedAmount[]
}>

export type RevenueAllocationIssue =
  | 'SNAPSHOT_INVALID'
  | 'ALLOCATION_VERSION_INVALID'
  | 'CURRENCY_INVALID'
  | 'PAYABLE_BASE_INVALID'
  | 'ALLOCATIONS_INVALID'
  | 'RETAINED_AMOUNTS_INVALID'
  | 'ALLOCATION_LINE_INVALID'
  | 'ALLOCATION_ID_DUPLICATE'
  | 'ALLOCATION_VERSION_MISMATCH'
  | 'ALLOCATION_CURRENCY_MISMATCH'
  | 'RETAINED_AMOUNT_INVALID'
  | 'RETAINED_CURRENCY_MISMATCH'
  | 'ALLOCATION_TOTAL_MISMATCH'

export type RevenueAllocationValidation =
  | Readonly<{
      valid: true
      allocationVersion: string
      currency: string
      allocatedMinor: string
      retainedMinor: string
      payableBaseMinor: string
    }>
  | Readonly<{ valid: false; issues: readonly RevenueAllocationIssue[] }>

const validText = (value: unknown, max = 256): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= max &&
  value.trim() === value &&
  !/[\u0000-\u001f\u007f]/.test(value)

// Strings are used instead of JS numbers so BIGINT minor-unit amounts remain exact.
const isMinorUnitString = (value: unknown, allowZero = false): value is string =>
  typeof value === 'string' &&
  /^(0|[1-9][0-9]*)$/.test(value) &&
  (allowZero || value !== '0')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Validates an immutable, already-calculated allocation snapshot.
 *
 * This function deliberately does not calculate percentages, perform FX,
 * determine tax, write ledger facts, or persist/approve a settlement. Those
 * decisions must be made by their authoritative, versioned domain inputs.
 */
export function validateRevenueAllocationSnapshot(
  value: unknown,
): RevenueAllocationValidation {
  const issues = new Set<RevenueAllocationIssue>()
  if (!isRecord(value)) {
    return { valid: false, issues: ['SNAPSHOT_INVALID'] }
  }

  const allocationVersion = value.allocationVersion
  const currency = value.currency
  const payableBaseMinor = value.payableBaseMinor
  const allocations = value.allocations
  const retainedAmounts = value.retainedAmounts

  if (!validText(allocationVersion, 128)) issues.add('ALLOCATION_VERSION_INVALID')
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) issues.add('CURRENCY_INVALID')
  if (!isMinorUnitString(payableBaseMinor, true)) issues.add('PAYABLE_BASE_INVALID')
  if (!Array.isArray(allocations)) issues.add('ALLOCATIONS_INVALID')
  if (!Array.isArray(retainedAmounts)) issues.add('RETAINED_AMOUNTS_INVALID')

  if (issues.size > 0) return { valid: false, issues: [...issues] }

  let allocated = 0n
  let retained = 0n
  const allocationIds = new Set<string>()

  for (const candidate of allocations as unknown[]) {
    if (!isRecord(candidate) ||
        !validText(candidate.allocationId, 128) ||
        !validText(candidate.allocationVersion, 128) ||
        !validText(candidate.beneficiaryId, 256) ||
        (!validText(candidate.ruleId, 128) && !validText(candidate.basis, 512)) ||
        !isMinorUnitString(candidate.amountMinor) ||
        !validText(candidate.reason, 512) ||
        !validText(candidate.sourceReference, 512)) {
      issues.add('ALLOCATION_LINE_INVALID')
      continue
    }

    if (allocationIds.has(candidate.allocationId)) issues.add('ALLOCATION_ID_DUPLICATE')
    allocationIds.add(candidate.allocationId)
    if (candidate.allocationVersion !== allocationVersion) issues.add('ALLOCATION_VERSION_MISMATCH')
    if (candidate.currency !== currency) issues.add('ALLOCATION_CURRENCY_MISMATCH')
    if (!isMinorUnitString(candidate.amountMinor)) continue
    allocated += BigInt(candidate.amountMinor)
  }

  for (const candidate of retainedAmounts as unknown[]) {
    if (!isRecord(candidate) ||
        !isMinorUnitString(candidate.amountMinor) ||
        !validText(candidate.reason, 512) ||
        !validText(candidate.sourceReference, 512)) {
      issues.add('RETAINED_AMOUNT_INVALID')
      continue
    }
    if (candidate.currency !== currency) issues.add('RETAINED_CURRENCY_MISMATCH')
    if (!isMinorUnitString(candidate.amountMinor)) continue
    retained += BigInt(candidate.amountMinor)
  }

  if (allocated + retained !== BigInt(payableBaseMinor as string)) {
    issues.add('ALLOCATION_TOTAL_MISMATCH')
  }

  if (issues.size > 0) return { valid: false, issues: [...issues] }

  return {
    valid: true,
    allocationVersion: allocationVersion as string,
    currency: currency as string,
    allocatedMinor: allocated.toString(),
    retainedMinor: retained.toString(),
    payableBaseMinor: payableBaseMinor as string,
  }
}
