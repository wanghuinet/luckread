import { Pool } from 'pg'
import { recordCreatorRevenueAllocationPostgres, CreatorRevenueAllocationError } from '../../src/creator-revenue-allocation-postgres.js'
import type { RevenueAllocationSnapshot } from '../../src/revenue-allocation-snapshot.js'

const connectionString = process.env.PGURL
if (!connectionString) throw new Error('PGURL_REQUIRED')
const pool = new Pool({ connectionString, max: 2 })
const sourceReference = 'order:pay007_runtime_order_001'
const snapshot: RevenueAllocationSnapshot = {
  settlementCalculationId: 'pay007_runtime_calc_001', allocationVersion: 'runtime-alloc-v1',
  calculationVersion: 'runtime-calc-v1', agreementVersion: 'agreement-v1', licenseVersion: 'license-v1',
  pricingVersion: 'pricing-v1', royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1',
  reportingPeriod: 'MONTHLY',
  basisSnapshot: { basis: 'ORDER', scope: sourceReference, sourceReference },
  rateSnapshot: { royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1' },
  participantsSnapshot: [{ partyRef: 'creator_pay007_runtime', shareType: 'PERCENTAGE', shareRate: '100/100',
    basis: 'authoritative agreement basis', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null }],
  calculatedAt: '2026-12-10T00:00:00Z', currency: 'USD', payableBaseMinor: '10000',
  allocations: [{ allocationId: 'pay007_runtime_line_001', allocationVersion: 'runtime-alloc-v1',
    beneficiaryId: 'creator_pay007_runtime', ruleId: 'agreement-rule-v1', amountMinor: '9000',
    currency: 'USD', reason: 'runtime creator allocation', sourceReference }],
  retainedAmounts: [{ amountMinor: '1000', currency: 'USD', reason: 'explicit retained amount', sourceReference }],
}
const command = { allocationId: 'pay007_runtime_allocation_001', sourceType: 'ORDER' as const,
  sourceId: 'pay007_runtime_order_001', sourceReference, idempotencyKey: 'pay007:runtime:allocation:001', snapshot }
try {
  const first = await recordCreatorRevenueAllocationPostgres(pool, command)
  if (first.replayed || first.state !== 'RECORDED' || first.beneficiaryLineCount !== 1 || first.retainedLineCount !== 1) {
    throw new Error('PAY007_FIRST_PERSISTENCE_ASSERTION_FAILED')
  }
  const replay = await recordCreatorRevenueAllocationPostgres(pool, command)
  if (!replay.replayed || replay.allocationId !== first.allocationId) throw new Error('PAY007_IDEMPOTENT_REPLAY_ASSERTION_FAILED')
  const changed = { ...command, snapshot: { ...snapshot, allocations: [{ ...snapshot.allocations[0]!, reason: 'tampered replay' }] } }
  let conflict = false
  try { await recordCreatorRevenueAllocationPostgres(pool, changed) }
  catch (error) { conflict = error instanceof CreatorRevenueAllocationError && error.code === 'IDEMPOTENCY_CONFLICT' }
  if (!conflict) throw new Error('PAY007_CHANGED_REPLAY_DID_NOT_CONFLICT')
  const counts = await pool.query<{ headers: string; lines: string }>(
    `SELECT (SELECT count(*)::text FROM creator_revenue_allocations WHERE allocation_id=$1) AS headers,
            (SELECT count(*)::text FROM creator_revenue_allocation_lines WHERE allocation_id=$1) AS lines`,
    [command.allocationId],
  )
  if (counts.rows[0]?.headers !== '1' || counts.rows[0]?.lines !== '2') throw new Error('PAY007_PERSISTED_ROW_COUNT_MISMATCH')
  process.stdout.write('PAY-007 PostgreSQL runtime rehearsal passed: immutable snapshot, two lines, exact replay, changed-payload conflict.\\n')
} finally {
  await pool.end()
}
