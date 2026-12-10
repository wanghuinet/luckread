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

export type RevenueShareParticipantSnapshot = Readonly<{
  partyRef: string
  shareType: string
  basis: string
  shareRate?: string
  fixedAmount?: Readonly<{ amountMinor: string; currency: string }>
  effectiveFrom: string
  effectiveTo: string | null
}>

export type RevenueAllocationSnapshot = Readonly<{
  settlementCalculationId: string
  allocationVersion: string
  calculationVersion: string
  agreementVersion: string
  licenseVersion: string
  pricingVersion: string
  royaltyRuleVersion: string
  commissionRuleVersion: string
  reportingPeriod: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'CUSTOM'
  basisSnapshot: Readonly<Record<string, unknown>>
  rateSnapshot: Readonly<Record<string, unknown>>
  participantsSnapshot: readonly RevenueShareParticipantSnapshot[]
  calculatedAt: string
  currency: string
  payableBaseMinor: string
  allocations: readonly RevenueAllocationLine[]
  retainedAmounts: readonly RevenueRetainedAmount[]
}>

export type RevenueAllocationIssue =
  | 'SNAPSHOT_INVALID'
  | 'SETTLEMENT_CALCULATION_ID_INVALID'
  | 'ALLOCATION_VERSION_INVALID'
  | 'CALCULATION_VERSION_INVALID'
  | 'AGREEMENT_VERSION_INVALID'
  | 'LICENSE_VERSION_INVALID'
  | 'PRICING_VERSION_INVALID'
  | 'ROYALTY_RULE_VERSION_INVALID'
  | 'COMMISSION_RULE_VERSION_INVALID'
  | 'REPORTING_PERIOD_INVALID'
  | 'BASIS_SNAPSHOT_INVALID'
  | 'RATE_SNAPSHOT_INVALID'
  | 'PARTICIPANTS_SNAPSHOT_INVALID'
  | 'PARTICIPANT_SNAPSHOT_INVALID'
  | 'PARTICIPANT_EFFECTIVE_RANGE_INVALID'
  | 'PARTICIPANT_REFERENCE_MISSING'
  | 'CALCULATED_AT_INVALID'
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

const settlementBasisValues = new Set([
  'ORDER',
  'PAYMENT',
  'USAGE',
  'SALES',
  'CAMPAIGN',
  'DISTRIBUTION',
  'ROYALTY_REPORT',
  'REVENUE_SHARE_REPORT',
])

const isIsoTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
  if (!match || !Number.isFinite(Date.parse(value))) return false

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = Number(secondText)
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText)
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText)

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59 ||
      offsetHour > 23 || offsetMinute > 59) return false

  const calendarDate = new Date(0)
  calendarDate.setUTCFullYear(year, month - 1, day)
  calendarDate.setUTCHours(0, 0, 0, 0)
  return calendarDate.getUTCFullYear() === year &&
    calendarDate.getUTCMonth() === month - 1 &&
    calendarDate.getUTCDate() === day
}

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

  const settlementCalculationId = value.settlementCalculationId
  const allocationVersion = value.allocationVersion
  const currency = value.currency
  const participantsSnapshot = value.participantsSnapshot
  const payableBaseMinor = value.payableBaseMinor
  const allocations = value.allocations
  const retainedAmounts = value.retainedAmounts

  if (!validText(settlementCalculationId, 128)) issues.add('SETTLEMENT_CALCULATION_ID_INVALID')
  if (!validText(allocationVersion, 128)) issues.add('ALLOCATION_VERSION_INVALID')
  if (!validText(value.calculationVersion, 128)) issues.add('CALCULATION_VERSION_INVALID')
  if (!validText(value.agreementVersion, 128)) issues.add('AGREEMENT_VERSION_INVALID')
  if (!validText(value.licenseVersion, 128)) issues.add('LICENSE_VERSION_INVALID')
  if (!validText(value.pricingVersion, 128)) issues.add('PRICING_VERSION_INVALID')
  if (!validText(value.royaltyRuleVersion, 128)) issues.add('ROYALTY_RULE_VERSION_INVALID')
  if (!validText(value.commissionRuleVersion, 128)) issues.add('COMMISSION_RULE_VERSION_INVALID')
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL', 'CUSTOM'].includes(String(value.reportingPeriod))) issues.add('REPORTING_PERIOD_INVALID')
  if (!isRecord(value.basisSnapshot) ||
      Object.keys(value.basisSnapshot).length === 0 ||
      !validText(value.basisSnapshot.basis, 128) ||
      !settlementBasisValues.has(value.basisSnapshot.basis) ||
      !validText(value.basisSnapshot.scope, 256) ||
      !validText(value.basisSnapshot.sourceReference, 512)) issues.add('BASIS_SNAPSHOT_INVALID')
  if (!isRecord(value.rateSnapshot) ||
      Object.keys(value.rateSnapshot).length === 0 ||
      value.rateSnapshot.royaltyRuleVersion !== value.royaltyRuleVersion ||
      value.rateSnapshot.commissionRuleVersion !== value.commissionRuleVersion) issues.add('RATE_SNAPSHOT_INVALID')
  if (!Array.isArray(participantsSnapshot)) issues.add('PARTICIPANTS_SNAPSHOT_INVALID')
  if (!isIsoTimestamp(value.calculatedAt)) issues.add('CALCULATED_AT_INVALID')
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) issues.add('CURRENCY_INVALID')
  if (!isMinorUnitString(payableBaseMinor, true)) issues.add('PAYABLE_BASE_INVALID')
  if (!Array.isArray(allocations)) issues.add('ALLOCATIONS_INVALID')
  if (!Array.isArray(retainedAmounts)) issues.add('RETAINED_AMOUNTS_INVALID')

  if (issues.size > 0) return { valid: false, issues: [...issues] }

  const participantRefs = new Set<string>()
  for (const participant of participantsSnapshot as unknown[]) {
    if (!isRecord(participant) ||
        !validText(participant.partyRef, 256) ||
        !validText(participant.shareType, 64) ||
        !validText(participant.basis, 512) ||
        (!validText(participant.shareRate, 128) && participant.fixedAmount === undefined) ||
        (validText(participant.shareRate, 128) && participant.fixedAmount !== undefined) ||
        (participant.fixedAmount !== undefined &&
          !(isRecord(participant.fixedAmount) &&
            isMinorUnitString(participant.fixedAmount.amountMinor) &&
            participant.fixedAmount.currency === currency)) ||
        !isIsoTimestamp(participant.effectiveFrom) ||
        !(participant.effectiveTo === null || isIsoTimestamp(participant.effectiveTo))) {
      issues.add('PARTICIPANT_SNAPSHOT_INVALID')
      continue
    }
    if (participant.effectiveTo !== null &&
        Date.parse(participant.effectiveTo as string) <= Date.parse(participant.effectiveFrom as string)) {
      issues.add('PARTICIPANT_EFFECTIVE_RANGE_INVALID')
    }
    participantRefs.add(participant.partyRef)
  }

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
    if (!participantRefs.has(candidate.beneficiaryId)) issues.add('PARTICIPANT_REFERENCE_MISSING')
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
