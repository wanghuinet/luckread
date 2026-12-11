import { Pool } from 'pg'
import { handleCreatorRevenueAllocationRequest } from '../../src/creator-revenue-allocation-http-runtime.js'
import { getCreatorRevenueAllocationLifecyclePostgres } from '../../src/creator-revenue-allocation-postgres.js'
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
const httpRequest = (path: string, body: unknown, idempotencyKey: string) => new Request(
  'https://luckread-w07.internal' + path,
  {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-LuckRead-Caller': 'W01',
      'X-LuckRead-Transport-Version': '1.0',
      'X-LuckRead-Correlation-Id': 'pay007-runtime-rehearsal',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(body),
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
const invoke = async (path: string, body: unknown, idempotencyKey: string) => {
  const response = await handleCreatorRevenueAllocationRequest(httpRequest(path, body, idempotencyKey), dependencies)
  if (!response) throw new Error('PAY007_INTERNAL_ROUTE_NOT_FOUND')
  return { status: response.status, body: await response.json() as {
    data?: { allocationId: string; relatedAllocationId?: string | null; state: string; replayed: boolean;
      beneficiaryLineCount?: number; retainedLineCount?: number }
    error?: { code: string }
  } }
}
const createBody = {
  allocationId: command.allocationId, sourceType: command.sourceType, sourceId: command.sourceId,
  sourceReference: command.sourceReference, snapshot,
}
try {
  const first = await invoke('/internal/creator-revenue-allocations', createBody, command.idempotencyKey)
  if (first.status !== 201 || first.body.data?.replayed || first.body.data?.state !== 'RECORDED' ||
      first.body.data?.beneficiaryLineCount !== 1 || first.body.data?.retainedLineCount !== 1) {
    throw new Error('PAY007_FIRST_HTTP_PERSISTENCE_ASSERTION_FAILED')
  }
  const replay = await invoke('/internal/creator-revenue-allocations', createBody, command.idempotencyKey)
  if (replay.status !== 200 || !replay.body.data?.replayed ||
      replay.body.data?.allocationId !== first.body.data?.allocationId) {
    throw new Error('PAY007_HTTP_IDEMPOTENT_REPLAY_ASSERTION_FAILED')
  }
  const changed = { ...createBody, snapshot: { ...snapshot, allocations: [{ ...snapshot.allocations[0]!, reason: 'tampered replay' }] } }
  const conflict = await invoke('/internal/creator-revenue-allocations', changed, command.idempotencyKey)
  if (conflict.status !== 409 || conflict.body.error?.code !== 'IDEMPOTENCY_CONFLICT') {
    throw new Error('PAY007_HTTP_CHANGED_REPLAY_DID_NOT_CONFLICT')
  }

  const replacementId = 'pay007_runtime_allocation_002'
  const replacementSnapshot: RevenueAllocationSnapshot = {
    ...snapshot, settlementCalculationId: 'pay007_runtime_calc_002', allocationVersion: 'runtime-alloc-v2',
    calculationVersion: 'runtime-calc-v2',
    participantsSnapshot: snapshot.participantsSnapshot.map((participant) => ({ ...participant, shareRate: '85/100' })),
    allocations: [{ ...snapshot.allocations[0]!, allocationId: 'pay007_runtime_line_002',
      allocationVersion: 'runtime-alloc-v2', amountMinor: '8500' }],
    retainedAmounts: [{ amountMinor: '1500', currency: 'USD', reason: 'revised retained amount', sourceReference }],
  }
  const rebuildBody = { reason: 'corrected source split', newAllocation: {
    allocationId: replacementId, sourceType: command.sourceType, sourceId: command.sourceId,
    sourceReference: command.sourceReference, snapshot: replacementSnapshot,
  } }
  const rebuildKey = 'pay007:runtime:rebuild:001'
  const rebuilt = await invoke('/internal/creator-revenue-allocations/' + command.allocationId + '/rebuild', rebuildBody, rebuildKey)
  if (rebuilt.status !== 201 || rebuilt.body.data?.state !== 'REBUILT' ||
      rebuilt.body.data?.relatedAllocationId !== replacementId || rebuilt.body.data?.replayed) {
    throw new Error('PAY007_HTTP_REBUILD_ASSERTION_FAILED')
  }
  const rebuildReplay = await invoke('/internal/creator-revenue-allocations/' + command.allocationId + '/rebuild', rebuildBody, rebuildKey)
  if (rebuildReplay.status !== 200 || !rebuildReplay.body.data?.replayed) {
    throw new Error('PAY007_HTTP_REBUILD_REPLAY_ASSERTION_FAILED')
  }
  const oldLifecycle = await getCreatorRevenueAllocationLifecyclePostgres(pool as unknown as W07WebhookPostgresPool, command.allocationId)
  const replacementLifecycle = await getCreatorRevenueAllocationLifecyclePostgres(pool as unknown as W07WebhookPostgresPool, replacementId)
  if (oldLifecycle.state !== 'SUPERSEDED' || oldLifecycle.relatedAllocationId !== replacementId ||
      replacementLifecycle.state !== 'ACTIVE') throw new Error('PAY007_REBUILD_LIFECYCLE_STATE_MISMATCH')

  const revokeBody = { reason: 'source refunded' }
  const revokeKey = 'pay007:runtime:revoke:002'
  const revoked = await invoke('/internal/creator-revenue-allocations/' + replacementId + '/revoke', revokeBody, revokeKey)
  if (revoked.status !== 201 || revoked.body.data?.state !== 'REVOKED' || revoked.body.data?.replayed) {
    throw new Error('PAY007_HTTP_REVOKE_ASSERTION_FAILED')
  }
  const revokeReplay = await invoke('/internal/creator-revenue-allocations/' + replacementId + '/revoke', revokeBody, revokeKey)
  if (revokeReplay.status !== 200 || !revokeReplay.body.data?.replayed) {
    throw new Error('PAY007_HTTP_REVOKE_REPLAY_ASSERTION_FAILED')
  }
  const revokedLifecycle = await getCreatorRevenueAllocationLifecyclePostgres(pool as unknown as W07WebhookPostgresPool, replacementId)
  if (revokedLifecycle.state !== 'REVOKED') throw new Error('PAY007_REVOKE_LIFECYCLE_STATE_MISMATCH')

  const counts = await pool.query<{ headers: string; lines: string; events: string }>(
    `SELECT (SELECT count(*)::text FROM creator_revenue_allocations WHERE allocation_id IN ($1,$2)) AS headers,
            (SELECT count(*)::text FROM creator_revenue_allocation_lines WHERE allocation_id IN ($1,$2)) AS lines,
            (SELECT count(*)::text FROM creator_revenue_allocation_events WHERE allocation_id IN ($1,$2)) AS events`,
    [command.allocationId,replacementId],
  )
  if (counts.rows[0]?.headers !== '2' || counts.rows[0]?.lines !== '4' || counts.rows[0]?.events !== '2') {
    throw new Error('PAY007_LIFECYCLE_PERSISTED_ROW_COUNT_MISMATCH')
  }
  process.stdout.write('PAY-007 PostgreSQL 18 HTTP runtime rehearsal passed: create/replay/conflict, append-only rebuild and revoke, rollback-safe lifecycle events, and source-state reads.\\n')
} finally {
  await pool.end()
}
