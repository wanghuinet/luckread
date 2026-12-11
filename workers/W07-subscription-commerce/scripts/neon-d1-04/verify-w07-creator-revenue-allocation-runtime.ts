import { Pool } from 'pg'
import { handleCreatorRevenueAllocationRequest } from '../../src/creator-revenue-allocation-http-runtime.js'
import type { W07WebhookPostgresPool } from '../../src/payment-webhook-database-postgres.js'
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
const httpRequest = (snapshotValue: RevenueAllocationSnapshot) => new Request(
  'https://luckread-w07.internal/internal/creator-revenue-allocations',
  {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Correlation-Id': 'pay007-runtime-rehearsal',
      'Idempotency-Key': command.idempotencyKey,
    },
    body: JSON.stringify({
      allocationId: command.allocationId,
      sourceType: command.sourceType,
      sourceId: command.sourceId,
      sourceReference: command.sourceReference,
      snapshot: snapshotValue,
    }),
  },
)
const dependencies = {
  enabled: true,
  assertTransport: (request: Request) => {
    if (request.headers.get('X-LuckRead-Caller') !== 'W01' ||
        request.headers.get('X-LuckRead-Transport-Version') !== '1.0' ||
        !request.headers.get('X-LuckRead-Correlation-Id') ||
        request.headers.has('Authorization') || request.headers.has('Cookie')) {
      throw new Error('PAY007_INTERNAL_TRANSPORT_ASSERTION_FAILED')
    }
  },
  applyRateLimit: async () => undefined,
  getPool: () => pool as unknown as W07WebhookPostgresPool,
}
const invoke = async (snapshotValue: RevenueAllocationSnapshot) => {
  const response = await handleCreatorRevenueAllocationRequest(httpRequest(snapshotValue), dependencies)
  if (!response) throw new Error('PAY007_INTERNAL_ROUTE_NOT_FOUND')
  return { status: response.status, body: await response.json() as {
    data?: { allocationId: string; state: string; replayed: boolean; beneficiaryLineCount: number; retainedLineCount: number }
    error?: { code: string }
  } }
}
try {
  const first = await invoke(snapshot)
  if (first.status !== 201 || first.body.data?.replayed ||
      first.body.data?.state !== 'RECORDED' ||
      first.body.data?.beneficiaryLineCount !== 1 || first.body.data?.retainedLineCount !== 1) {
    throw new Error('PAY007_FIRST_HTTP_PERSISTENCE_ASSERTION_FAILED')
  }
  const replay = await invoke(snapshot)
  if (replay.status !== 200 || !replay.body.data?.replayed ||
      replay.body.data?.allocationId !== first.body.data?.allocationId) {
    throw new Error('PAY007_HTTP_IDEMPOTENT_REPLAY_ASSERTION_FAILED')
  }
  const changed = { ...snapshot, allocations: [{ ...snapshot.allocations[0]!, reason: 'tampered replay' }] }
  const conflict = await invoke(changed)
  if (conflict.status !== 409 || conflict.body.error?.code !== 'IDEMPOTENCY_CONFLICT') {
    throw new Error('PAY007_HTTP_CHANGED_REPLAY_DID_NOT_CONFLICT')
  }
  const counts = await pool.query<{ headers: string; lines: string }>(
    `SELECT (SELECT count(*)::text FROM creator_revenue_allocations WHERE allocation_id=$1) AS headers,
            (SELECT count(*)::text FROM creator_revenue_allocation_lines WHERE allocation_id=$1) AS lines`,
    [command.allocationId],
  )
  if (counts.rows[0]?.headers !== '1' || counts.rows[0]?.lines !== '2') throw new Error('PAY007_PERSISTED_ROW_COUNT_MISMATCH')
  process.stdout.write('PAY-007 PostgreSQL 18 HTTP runtime rehearsal passed: W01 service binding, immutable snapshot, two lines, exact replay, changed-payload conflict.\\n')
} finally {
  await pool.end()
}
