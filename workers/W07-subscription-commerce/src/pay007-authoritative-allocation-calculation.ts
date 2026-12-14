import type { RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

export type Pay007AuthorityBundle = Readonly<{
  creatorId: string
  representation: Readonly<{
    status: 'ACTIVE' | 'PENDING' | 'EXPIRED' | 'TERMINATED' | 'DISPUTED'
    creatorId: string
    mcnId: string | null
    agreementVersion: string
    effectiveFrom: string
    effectiveTo: string | null
    evidenceRef: string
  }> | null
  ip: Readonly<{
    ipId: string
    state: 'ACTIVE' | 'RESTRICTED' | 'DISPUTED' | 'SUSPENDED' | 'CLOSED'
    owners: readonly Readonly<{
      beneficiaryId: string
      state: 'ACTIVE' | 'INACTIVE' | 'DISPUTED'
      effectiveFrom: string
      effectiveTo: string | null
      evidenceRef: string
    }>[]
  }>
  license: Readonly<{
    licenseId: string
    state: 'ACTIVE' | 'DRAFT' | 'PENDING' | 'EXPIRED' | 'REVOKED' | 'TERMINATED' | 'DISPUTED'
    version: string
    agreementVersion: string
    effectiveFrom: string
    effectiveTo: string | null
    territory: string
    channel: string
    workType: string
    evidenceRef: string
  }>
  disputeOpen: boolean
  allocationRules: readonly Readonly<{
    ruleId: string
    ruleVersion: number
    agreementVersion: string
    beneficiaryId: string
    kind: 'ROYALTY' | 'REVENUE_SHARE' | 'COMMISSION'
    basis: string
    shareBps: number
    effectiveFrom: string
    effectiveTo: string | null
    evidenceRef: string
  }>[]
}>

export type Pay007CalculationCommand = Readonly<{
  allocationId: string
  sourceType: 'ORDER' | 'PAYMENT' | 'USAGE' | 'SALES' | 'CAMPAIGN' | 'DISTRIBUTION' | 'ROYALTY_REPORT' | 'REVENUE_SHARE_REPORT'
  sourceId: string
  sourceReference: string
  payableBaseMinor: string
  currency: string
  allocationVersion: string
  calculationVersion: string
  agreementVersion: string
  licenseVersion: string
  licenseAgreementVersion: string
  pricingVersion: string
  royaltyRuleVersion: string
  commissionRuleVersion: string
  reportingPeriod: RevenueAllocationSnapshot['reportingPeriod']
  calculatedAt: string
  requestedScope: Readonly<{ territory: string; channel: string; workType: string }>
  authority: Pay007AuthorityBundle
}>

export type Pay007CalculationErrorCode =
  | 'INVALID_INPUT'
  | 'REPRESENTATION_NOT_EFFECTIVE'
  | 'CREATOR_MISMATCH'
  | 'IP_NOT_COMMERCIALLY_CLEAR'
  | 'IP_OWNER_NOT_EFFECTIVE'
  | 'LICENSE_NOT_EFFECTIVE'
  | 'LICENSE_SCOPE_MISMATCH'
  | 'AGREEMENT_VERSION_MISMATCH'
  | 'LICENSE_VERSION_MISMATCH'
  | 'LICENSE_AGREEMENT_VERSION_MISMATCH'
  | 'ALLOCATION_RULE_NOT_EFFECTIVE'
  | 'ALLOCATION_RULE_AGREEMENT_MISMATCH'
  | 'ALLOCATION_RULE_BASIS_UNSUPPORTED'
  | 'ALLOCATION_BENEFICIARY_UNAUTHORIZED'
  | 'ALLOCATION_RULE_TOTAL_EXCEEDED'
  | 'ALLOCATION_RULE_DUPLICATE'
  | 'ALLOCATION_ARITHMETIC_INVALID'
  | 'SOURCE_IDENTITY_MISMATCH'

export class Pay007CalculationError extends Error {
  constructor(readonly code: Pay007CalculationErrorCode) {
    super(code)
    this.name = 'Pay007CalculationError'
  }
}

const fail = (code: Pay007CalculationErrorCode): never => { throw new Pay007CalculationError(code) }
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value &&
  value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value)
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
const effective = (from: string, to: string | null, at: number): boolean =>
  timestamp(from) && (to === null || timestamp(to)) &&
  Date.parse(from) <= at && (to === null || Date.parse(to) > at)
const validMinor = (value: string): boolean => /^(0|[1-9][0-9]*)$/.test(value)
const safeId = (value: string): boolean => text(value) && value.length <= 128
const safeAllocationId = (value: string): boolean => text(value) && value.length <= 60

/**
 * Converts versioned D20 authority facts into an immutable W07 allocation snapshot.
 * It never resolves identity or rights itself: callers must supply facts read from
 * their owning domains. No tax, FX, payment, ledger posting or payout is performed.
 */
export function calculatePay007Allocation(command: Pay007CalculationCommand): RevenueAllocationSnapshot {
  if (!command || !safeAllocationId(command.allocationId) || !safeId(command.sourceId) ||
      !text(command.sourceReference) || command.sourceReference !== command.sourceType.toLowerCase() + ':' + command.sourceId ||
      !validMinor(command.payableBaseMinor) ||
      !/^[A-Z]{3}$/.test(command.currency) || !timestamp(command.calculatedAt) ||
      !safeId(command.allocationVersion) || !safeId(command.calculationVersion) ||
      !safeId(command.agreementVersion) || !safeId(command.licenseVersion) || !safeId(command.licenseAgreementVersion) || !safeId(command.pricingVersion) ||
      !safeId(command.royaltyRuleVersion) || !safeId(command.commissionRuleVersion) ||
      !text(command.creatorId) || !command.authority || !command.requestedScope ||
      !text(command.requestedScope.territory) || !text(command.requestedScope.channel) ||
      !text(command.requestedScope.workType)) fail('INVALID_INPUT')

  const at = Date.parse(command.calculatedAt)
  const facts = command.authority
  const representation = facts.representation
  if (facts.creatorId !== command.creatorId) fail('CREATOR_MISMATCH')
  if (representation) {
    if (representation.creatorId !== command.creatorId) fail('CREATOR_MISMATCH')
    if (representation.mcnId !== null && !safeId(representation.mcnId)) fail('INVALID_INPUT')
    if (representation.status !== 'ACTIVE' ||
        !effective(representation.effectiveFrom, representation.effectiveTo, at) ||
        !text(representation.evidenceRef) || !safeId(representation.agreementVersion)) {
      fail('REPRESENTATION_NOT_EFFECTIVE')
    }
    if (representation.agreementVersion !== command.agreementVersion) fail('AGREEMENT_VERSION_MISMATCH')
  } else if (command.agreementVersion !== 'SELF') {
    fail('AGREEMENT_VERSION_MISMATCH')
  }
  if (!safeId(facts.ip.ipId) || facts.ip.state !== 'ACTIVE' || facts.disputeOpen) fail('IP_NOT_COMMERCIALLY_CLEAR')
  const effectiveOwners = facts.ip.owners.filter(owner =>
    owner.state === 'ACTIVE' && text(owner.beneficiaryId) &&
    text(owner.evidenceRef) && effective(owner.effectiveFrom, owner.effectiveTo, at))
  if (!effectiveOwners.some(owner => owner.beneficiaryId === command.creatorId)) {
    fail('IP_OWNER_NOT_EFFECTIVE')
  }

  const license = facts.license
  if (!safeId(license.licenseId) || license.state !== 'ACTIVE' ||
      !effective(license.effectiveFrom, license.effectiveTo, at) || !text(license.evidenceRef)) {
    fail('LICENSE_NOT_EFFECTIVE')
  }
  if (license.version !== command.licenseVersion) fail('LICENSE_VERSION_MISMATCH')
  if (!safeId(license.agreementVersion) || license.agreementVersion !== command.licenseAgreementVersion) fail('LICENSE_AGREEMENT_VERSION_MISMATCH')
  const licenseTerritory = license.territory
  const requestedTerritory = command.requestedScope.territory
  const territoryCovered = licenseTerritory === 'WORLDWIDE' || licenseTerritory === requestedTerritory ||
    (requestedTerritory.startsWith(licenseTerritory + '-') && /^[A-Z]{2}$/.test(licenseTerritory))
  if (!territoryCovered || license.channel !== command.requestedScope.channel ||
      license.workType !== command.requestedScope.workType) fail('LICENSE_SCOPE_MISMATCH')

  const ownerIds = new Set(effectiveOwners.map(owner => owner.beneficiaryId))
  const authorized = new Set<string>(ownerIds)
  if (representation?.mcnId) authorized.add(representation.mcnId)

  const rules = facts.allocationRules
  if (!Array.isArray(rules) || rules.length === 0) fail('INVALID_INPUT')
  const seen = new Set<string>()
  let totalBps = 0
  for (const rule of rules) {
    if (rule.agreementVersion !== license.agreementVersion) fail('ALLOCATION_RULE_AGREEMENT_MISMATCH')
    if (!safeId(rule.ruleId) || rule.ruleId.length > 60 || !Number.isSafeInteger(rule.ruleVersion) || rule.ruleVersion < 1 ||
        !text(rule.beneficiaryId) || !text(rule.evidenceRef) ||
        !text(rule.basis) || !['ROYALTY', 'REVENUE_SHARE', 'COMMISSION'].includes(rule.kind) || !Number.isInteger(rule.shareBps) || rule.shareBps < 0 ||
        rule.shareBps > 10_000 || !effective(rule.effectiveFrom, rule.effectiveTo, at)) {
      fail('ALLOCATION_RULE_NOT_EFFECTIVE')
    }
    if (seen.has(rule.ruleId)) fail('ALLOCATION_RULE_DUPLICATE')
    seen.add(rule.ruleId)
    if (!authorized.has(rule.beneficiaryId)) fail('ALLOCATION_BENEFICIARY_UNAUTHORIZED')
    totalBps += rule.shareBps
  }
  if (totalBps > 10_000) fail('ALLOCATION_RULE_TOTAL_EXCEEDED')
  if (new Set(rules.map(rule => rule.basis)).size !== 1 || rules[0]?.basis !== 'NET_SALES') fail('ALLOCATION_RULE_BASIS_UNSUPPORTED')

  const base = BigInt(command.payableBaseMinor)
  const weighted = rules.map(rule => {
    const numerator = base * BigInt(rule.shareBps)
    return { rule, amount: numerator / 10_000n, remainder: numerator % 10_000n }
  })
  const targetAllocated = base * BigInt(totalBps) / 10_000n
  let floorTotal = weighted.reduce((sum, item) => sum + item.amount, 0n)
  let residual = targetAllocated - floorTotal
  const ranked = [...weighted].sort((a, b) =>
    a.remainder === b.remainder ? a.rule.ruleId.localeCompare(b.rule.ruleId) :
      a.remainder > b.remainder ? -1 : 1)
  for (const item of ranked) {
    if (residual <= 0n) break
    const found = weighted.find(candidate => candidate.rule.ruleId === item.rule.ruleId)!
    found.amount += 1n
    residual -= 1n
  }
  if (residual !== 0n) fail('ALLOCATION_ARITHMETIC_INVALID')

  const allocations = weighted.filter(item => item.amount > 0n).map(({ rule, amount }) => ({
    allocationId: `${command.allocationId}:${rule.ruleId}`,
    allocationVersion: command.allocationVersion,
    beneficiaryId: rule.beneficiaryId,
    ruleId: rule.ruleId,
    basis: rule.basis,
    amountMinor: amount.toString(),
    currency: command.currency,
    reason: rule.kind,
    sourceReference: rule.evidenceRef,
  }))
  const allocated = allocations.reduce((sum, line) => sum + BigInt(line.amountMinor), 0n)
  const retained = base - allocated
  const participantsSnapshot = rules.map(rule => ({
    partyRef: rule.beneficiaryId,
    shareType: rule.kind,
    basis: rule.basis,
    shareRate: `${rule.shareBps}/10000`,
    effectiveFrom: rule.effectiveFrom,
    effectiveTo: rule.effectiveTo,
  }))

  return {
    settlementCalculationId: command.allocationId,
    allocationVersion: command.allocationVersion,
    calculationVersion: command.calculationVersion,
    agreementVersion: command.agreementVersion,
    licenseVersion: command.licenseVersion,
    pricingVersion: command.pricingVersion,
    royaltyRuleVersion: command.royaltyRuleVersion,
    commissionRuleVersion: command.commissionRuleVersion,
    reportingPeriod: command.reportingPeriod,
    basisSnapshot: {
      basis: command.sourceType,
      scope: `${facts.ip.ipId}:${command.requestedScope.territory}:${command.requestedScope.channel}:${command.requestedScope.workType}`,
      sourceReference: command.sourceReference,
      creatorId: command.creatorId,
      representationEvidenceRef: representation?.evidenceRef ?? null,
      representationAgreementVersion: representation?.agreementVersion ?? null,
      licenseAgreementVersion: license.agreementVersion,
      ipId: facts.ip.ipId,
      licenseId: license.licenseId,
      licenseEvidenceRef: license.evidenceRef,
      disputeOpen: facts.disputeOpen,
    },
    rateSnapshot: {
      royaltyRuleVersion: command.royaltyRuleVersion,
      commissionRuleVersion: command.commissionRuleVersion,
      allocationRules: rules.map(rule => ({
        ruleId: rule.ruleId, ruleVersion: rule.ruleVersion, agreementVersion: rule.agreementVersion,
        beneficiaryId: rule.beneficiaryId, kind: rule.kind,
        shareBps: rule.shareBps, evidenceRef: rule.evidenceRef,
      })),
    },
    participantsSnapshot,
    calculatedAt: command.calculatedAt,
    currency: command.currency,
    payableBaseMinor: command.payableBaseMinor,
    allocations,
    retainedAmounts: retained > 0n ? [{
      amountMinor: retained.toString(), currency: command.currency,
      reason: 'UNALLOCATED_RULE_SHARE_RETAINED', sourceReference: command.sourceReference,
    }] : [],
  }
}
