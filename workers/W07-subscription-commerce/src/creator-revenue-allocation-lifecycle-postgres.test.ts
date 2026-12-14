import { describe, expect, it } from 'vitest'
import {
  CreatorRevenueAllocationError,
  getCreatorRevenueAllocationLifecyclePostgres,
  rebuildCreatorRevenueAllocationPostgres,
  revokeCreatorRevenueAllocationPostgres,
} from './creator-revenue-allocation-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const snapshot: RevenueAllocationSnapshot = {
  settlementCalculationId: 'calc_001', allocationVersion: 'alloc-v1', calculationVersion: 'calc-v1',
  agreementVersion: 'agreement-v1', licenseVersion: 'license-v1', pricingVersion: 'pricing-v1',
  royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1', reportingPeriod: 'MONTHLY',
  basisSnapshot: { basis: 'ORDER', scope: 'order:ord_001', sourceReference: 'order:ord_001' },
  rateSnapshot: { royaltyRuleVersion: 'royalty-v1', commissionRuleVersion: 'commission-v1' },
  participantsSnapshot: [{ partyRef: 'creator_001', shareType: 'PERCENTAGE', shareRate: '100/100',
    basis: 'Contract-defined basis', effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null }],
  calculatedAt: '2026-12-10T00:00:00Z', currency: 'USD', payableBaseMinor: '10000',
  allocations: [{ allocationId: 'line_001', allocationVersion: 'alloc-v1', beneficiaryId: 'creator_001',
    ruleId: 'creator-rule-v1', amountMinor: '9000', currency: 'USD', reason: 'Contractual creator share',
    sourceReference: 'order:ord_001' }],
  retainedAmounts: [{ amountMinor: '1000', currency: 'USD', reason: 'Explicit retained amount', sourceReference: 'order:ord_001' }],
}
const oldAllocation = {
  allocationId: 'cra_001', sourceType: 'ORDER', sourceId: 'ord_001', sourceReference: 'order:ord_001',
  idempotencyKey: 'original:001', requestHash: 'a'.repeat(64), settlementCalculationId: 'calc_001', state: 'RECORDED',
}
type State = {
  allocations: Map<string, Record<string, unknown>>
  events: Map<string, Record<string, unknown>>
  lineCount: number
}
function fixture(options: { failAt?: string } = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const state: State = {
    allocations: new Map([[String(oldAllocation.allocationId), { ...oldAllocation }]]),
    events: new Map(), lineCount: 0,
  }
  let before: State | null = null
  const query = async <Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: unknown[] = []) => {
    calls.push({ sql, values })
    const normalized = sql.replace(/\s+/g, ' ').trim()
    if (options.failAt && normalized.includes(options.failAt)) throw new Error('injected database failure')
    if (normalized === 'BEGIN') {
      before = { allocations: new Map(state.allocations), events: new Map(state.events), lineCount: state.lineCount }
      return { rows: [], rowCount: 0 }
    }
    if (normalized === 'COMMIT') { before = null; return { rows: [], rowCount: 0 } }
    if (normalized === 'ROLLBACK') {
      if (before) {
        state.allocations = new Map(before.allocations)
        state.events = new Map(before.events)
        state.lineCount = before.lineCount
      }
      before = null
      return { rows: [], rowCount: 0 }
    }
    if (normalized.includes('FROM creator_revenue_allocation_events WHERE idempotency_key=$1')) {
      const event = state.events.get(String(values[0]))
      return { rows: event ? [event] as unknown as Row[] : [], rowCount: event ? 1 : 0 }
    }
    if (normalized.includes('FROM creator_revenue_allocation_events WHERE allocation_id=$1')) {
      const event = [...state.events.values()].find((row) => row.allocation_id === values[0])
      if (normalized.startsWith('SELECT event_type')) {
        return { rows: event ? [{ event_type: event.event_type, related_allocation_id: event.related_allocation_id }] as unknown as Row[] : [], rowCount: event ? 1 : 0 }
      }
      return { rows: event ? [{ event_id: event.event_id }] as unknown as Row[] : [], rowCount: event ? 1 : 0 }
    }
    if (normalized.includes('FROM creator_revenue_allocations WHERE allocation_id=$1')) {
      const allocation = state.allocations.get(String(values[0]))
      if (normalized.startsWith('SELECT source_type')) {
        return { rows: allocation ? [{ source_type: allocation.sourceType, source_id: allocation.sourceId,
          source_reference: allocation.sourceReference }] as unknown as Row[] : [], rowCount: allocation ? 1 : 0 }
      }
      return { rows: allocation ? [{ allocation_id: allocation.allocationId }] as unknown as Row[] : [], rowCount: allocation ? 1 : 0 }
    }
    if (normalized.includes('FROM creator_revenue_allocations a LEFT JOIN creator_revenue_allocation_events')) {
      const [sourceType, sourceId, excludedAllocationId] = values
      const rows = [...state.allocations.values()]
        .filter((allocation) => allocation.sourceType === sourceType && allocation.sourceId === sourceId &&
          allocation.allocationId !== excludedAllocationId)
        .map((allocation) => ({
          allocation_id: allocation.allocationId,
          event_type: [...state.events.values()].find((event) => event.allocation_id === allocation.allocationId)?.event_type ?? null,
        }))
      return { rows: rows as unknown as Row[], rowCount: rows.length }
    }
    if (normalized.includes('INSERT INTO creator_revenue_allocations')) {
      const allocationId = String(values[0])
      const idempotencyKey = String(values[5])
      const existing = [...state.allocations.values()].find((row) => row.idempotencyKey === idempotencyKey)
      if (existing) return { rows: [], rowCount: 0 }
      const row = { allocationId, settlementCalculationId: values[1], sourceType: values[2], sourceId: values[3],
        sourceReference: values[4], idempotencyKey, requestHash: values[6], state: 'RECORDED' }
      state.allocations.set(allocationId, row)
      return { rows: [{ allocation_id: allocationId }] as unknown as Row[], rowCount: 1 }
    }
    if (normalized.includes('SELECT allocation_id,settlement_calculation_id,request_hash,state')) {
      const row = [...state.allocations.values()].find((item) => item.idempotencyKey === values[0])
      return { rows: row ? [{ allocation_id: row.allocationId, settlement_calculation_id: row.settlementCalculationId,
        request_hash: row.requestHash, state: row.state }] as unknown as Row[] : [], rowCount: row ? 1 : 0 }
    }
    if (normalized.includes('INSERT INTO creator_revenue_allocation_lines')) {
      state.lineCount += 1
      return { rows: [], rowCount: 1 }
    }
    if (normalized.includes('INSERT INTO creator_revenue_allocation_events')) {
      const isRevoke = normalized.includes("'REVOKED'")
      const [eventId, allocationId, relatedAllocationId, sourceType, sourceId, sourceReference,
        reason, idempotencyKey, requestHash] = isRevoke
          ? [values[0], values[1], null, values[2], values[3], values[4], values[5], values[6], values[7]]
          : values
      const row = { event_id: eventId, allocation_id: allocationId, related_allocation_id: relatedAllocationId,
        event_type: isRevoke ? 'REVOKED' : 'REBUILT', source_type: sourceType, source_id: sourceId,
        source_reference: sourceReference, reason, idempotency_key: idempotencyKey, request_hash: requestHash }
      state.events.set(String(idempotencyKey), row)
      return { rows: [], rowCount: 1 }
    }
    return { rows: [], rowCount: 1 }
  }
  const client = { query, release: () => undefined }
  return { pool: { connect: async () => client, query } as unknown as W07WebhookPostgresPool, calls, state }
}
const rebuildCommand = {
  allocationId: 'cra_001', reason: 'corrected source split', idempotencyKey: 'rebuild:001',
  newAllocation: {
    allocationId: 'cra_002', sourceType: 'ORDER' as const, sourceId: 'ord_001', sourceReference: 'order:ord_001',
    snapshot: { ...snapshot, settlementCalculationId: 'calc_002', allocationVersion: 'alloc-v2', calculationVersion: 'calc-v2',
      allocations: [{ ...snapshot.allocations[0]!, allocationId: 'line_002', allocationVersion: 'alloc-v2', amountMinor: '8500' }],
      retainedAmounts: [{ amountMinor: '1500', currency: 'USD', reason: 'Revised retained amount', sourceReference: 'order:ord_001' }] },
  },
}

describe('PAY-007 append-only allocation source lifecycle', () => {
  it('appends an idempotent REVOKED event without updating or deleting allocation facts', async () => {
    const f = fixture()
    const command = { allocationId: 'cra_001', reason: 'source correction', idempotencyKey: 'revoke:001' }
    await expect(revokeCreatorRevenueAllocationPostgres(f.pool, command)).resolves.toMatchObject({
      allocationId: 'cra_001', relatedAllocationId: null, state: 'REVOKED', replayed: false,
    })
    await expect(revokeCreatorRevenueAllocationPostgres(f.pool, command)).resolves.toMatchObject({
      state: 'REVOKED', replayed: true,
    })
    await expect(revokeCreatorRevenueAllocationPostgres(f.pool, { ...command, reason: 'changed' }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' })
    await expect(revokeCreatorRevenueAllocationPostgres(f.pool, { ...command, idempotencyKey: 'revoke:002' }))
      .rejects.toMatchObject({ code: 'ALLOCATION_ALREADY_LIFECYCLED' })
    await expect(getCreatorRevenueAllocationLifecyclePostgres(f.pool, 'cra_001')).resolves.toEqual({
      allocationId: 'cra_001', relatedAllocationId: null, state: 'REVOKED',
    })
    expect(f.state.allocations.size).toBe(1)
    expect(f.state.events.size).toBe(1)
    expect(f.calls.some((call) => /\b(UPDATE|DELETE)\s+creator_revenue_allocation_(allocations|lines)/i.test(call.sql))).toBe(false)
  })

  it('atomically creates a replacement snapshot and links it with a REBUILT event', async () => {
    const f = fixture()
    await expect(rebuildCreatorRevenueAllocationPostgres(f.pool, rebuildCommand)).resolves.toMatchObject({
      allocationId: 'cra_001', relatedAllocationId: 'cra_002', state: 'REBUILT', replayed: false,
    })
    await expect(rebuildCreatorRevenueAllocationPostgres(f.pool, rebuildCommand)).resolves.toMatchObject({
      allocationId: 'cra_001', relatedAllocationId: 'cra_002', state: 'REBUILT', replayed: true,
    })
    await expect(getCreatorRevenueAllocationLifecyclePostgres(f.pool, 'cra_001')).resolves.toEqual({
      allocationId: 'cra_001', relatedAllocationId: 'cra_002', state: 'SUPERSEDED',
    })
    await expect(getCreatorRevenueAllocationLifecyclePostgres(f.pool, 'cra_002')).resolves.toEqual({
      allocationId: 'cra_002', relatedAllocationId: null, state: 'ACTIVE',
    })
    expect(f.state.allocations.size).toBe(2)
    expect(f.state.events.size).toBe(1)
    expect(f.state.lineCount).toBe(2)
    expect(f.calls.some((call) => call.sql === 'BEGIN')).toBe(true)
    expect(f.calls.some((call) => call.sql === 'COMMIT')).toBe(true)
    const sourceLockIndex = f.calls.findIndex((call) => call.sql.includes('pg_advisory_xact_lock'))
    const allocationRowLockIndex = f.calls.findIndex((call) =>
      call.sql.includes('SELECT source_type,source_id,source_reference') && call.sql.includes('FOR UPDATE'))
    expect(sourceLockIndex).toBeGreaterThanOrEqual(0)
    expect(sourceLockIndex).toBeLessThan(allocationRowLockIndex)
    expect(f.calls.some((call) => /\b(UPDATE|DELETE)\s+creator_revenue_allocation_(allocations|lines)/i.test(call.sql))).toBe(false)
  })

  it('rejects a source mismatch and rolls back replacement facts if lifecycle append fails', async () => {
    const mismatch = fixture()
    const mismatchedSource = {
      ...rebuildCommand.newAllocation, sourceId: 'ord_002', sourceReference: 'order:ord_002',
      snapshot: {
        ...rebuildCommand.newAllocation.snapshot,
        basisSnapshot: { ...rebuildCommand.newAllocation.snapshot.basisSnapshot, scope: 'order:ord_002', sourceReference: 'order:ord_002' },
        allocations: rebuildCommand.newAllocation.snapshot.allocations.map((line) => ({ ...line, sourceReference: 'order:ord_002' })),
        retainedAmounts: rebuildCommand.newAllocation.snapshot.retainedAmounts.map((line) => ({ ...line, sourceReference: 'order:ord_002' })),
      },
    }
    await expect(rebuildCreatorRevenueAllocationPostgres(mismatch.pool, {
      ...rebuildCommand, newAllocation: mismatchedSource,
    })).rejects.toMatchObject({ code: 'SOURCE_MISMATCH' })
    expect(mismatch.state.allocations.size).toBe(1)
    expect(mismatch.state.events.size).toBe(0)

    const failing = fixture({ failAt: 'INSERT INTO creator_revenue_allocation_events' })
    await expect(rebuildCreatorRevenueAllocationPostgres(failing.pool, rebuildCommand))
      .rejects.toMatchObject({ code: 'PERSISTENCE_FAILED' })
    expect(failing.state.allocations.size).toBe(1)
    expect(failing.state.events.size).toBe(0)
    expect(failing.state.lineCount).toBe(0)
    expect(failing.calls.at(-1)?.sql).toBe('ROLLBACK')
  })
})
