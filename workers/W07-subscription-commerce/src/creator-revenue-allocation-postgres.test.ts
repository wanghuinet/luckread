import { describe, expect, it, vi } from 'vitest'
import { recordCreatorRevenueAllocationPostgres, CreatorRevenueAllocationError } from './creator-revenue-allocation-postgres.js'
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
const command = { allocationId: 'cra_001', sourceType: 'ORDER' as const, sourceId: 'ord_001',
  sourceReference: 'order:ord_001', idempotencyKey: 'order:ord_001:allocation:v1', snapshot }

function fixture(options: { inserted?: boolean; existing?: Record<string, unknown>; sourceRows?: Record<string, unknown>[]; failAt?: string } = {}) {
  const calls: Array<{sql:string;values?:unknown[]}> = []
  const client = {
    async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string, values?:unknown[]) {
      calls.push({sql,values})
      if (options.failAt && sql.includes(options.failAt)) throw new Error('db failed')
      if (sql.includes('FROM creator_revenue_allocations a LEFT JOIN creator_revenue_allocation_events')) return { rows: (options.sourceRows ?? []) as unknown as Row[], rowCount: options.sourceRows?.length ?? 0 }
      if (sql.includes('INSERT INTO creator_revenue_allocations')) return { rows: options.inserted === false ? [] : [{allocation_id:'cra_001'}] as unknown as Row[], rowCount: 1 }
      if (sql.includes('SELECT allocation_id,settlement_calculation_id,request_hash,state')) return { rows: options.existing ? [options.existing] as unknown as Row[] : [], rowCount: options.existing ? 1 : 0 }
      return { rows: [], rowCount: 1 }
    },
    release: vi.fn(),
  }
  return { pool: { connect: async () => client } as unknown as W07WebhookPostgresPool, calls, client }
}

describe('PAY-007 immutable creator revenue allocation persistence', () => {
  it('persists header and beneficiary/retained lines in one PostgreSQL transaction', async () => {
    const f = fixture()
    await expect(recordCreatorRevenueAllocationPostgres(f.pool, command)).resolves.toMatchObject({
      allocationId:'cra_001', state:'RECORDED', replayed:false, beneficiaryLineCount:1, retainedLineCount:1,
    })
    expect(f.calls[0]?.sql).toBe('BEGIN')
    expect(f.calls.filter(x => x.sql.includes('INSERT INTO creator_revenue_allocation_lines'))).toHaveLength(2)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
    expect(f.calls.some(x => x.sql.includes('UPDATE ledger_transactions'))).toBe(false)
  })


  it('persists an MCN commission as a distinct beneficiary and keeps retained value non-beneficiary', async () => {
    const mcnSnapshot: RevenueAllocationSnapshot = {
      ...snapshot,
      payableBaseMinor: '10000',
      participantsSnapshot: [
        { partyRef: 'creator_001', shareType: 'ROYALTY', shareRate: '7000/10000', basis: 'NET_SALES',
          effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null },
        { partyRef: 'mcn_001', shareType: 'COMMISSION', shareRate: '2000/10000', basis: 'NET_SALES',
          effectiveFrom: '2026-01-01T00:00:00Z', effectiveTo: null },
      ],
      allocations: [
        { allocationId: 'line_creator_001', allocationVersion: 'alloc-v1', beneficiaryId: 'creator_001',
          ruleId: 'creator-rule-v1', basis: 'NET_SALES', amountMinor: '7000', currency: 'USD',
          reason: 'ROYALTY', sourceReference: 'rule:creator-v1' },
        { allocationId: 'line_mcn_001', allocationVersion: 'alloc-v1', beneficiaryId: 'mcn_001',
          ruleId: 'mcn-rule-v1', basis: 'NET_SALES', amountMinor: '2000', currency: 'USD',
          reason: 'COMMISSION', sourceReference: 'rule:mcn-v1' },
      ],
      retainedAmounts: [
        { amountMinor: '1000', currency: 'USD', reason: 'UNALLOCATED_RULE_SHARE_RETAINED', sourceReference: 'order:ord_001' },
      ],
    }
    const f = fixture()
    await expect(recordCreatorRevenueAllocationPostgres(f.pool, {
      ...command, allocationId: 'cra_mcn_001', idempotencyKey: 'order:ord_001:allocation:mcn-v1', snapshot: mcnSnapshot,
    })).resolves.toMatchObject({
      allocationId: 'cra_mcn_001', state: 'RECORDED', beneficiaryLineCount: 2, retainedLineCount: 1,
    })
    const beneficiaryInserts = f.calls.filter(x => x.sql.includes("VALUES ($1,$2,'BENEFICIARY'"))
    expect(beneficiaryInserts.map(x => ({
      beneficiaryId: x.values?.[2], ruleId: x.values?.[3], amountMinor: x.values?.[5], reason: x.values?.[7],
    }))).toEqual([
      { beneficiaryId: 'creator_001', ruleId: 'creator-rule-v1', amountMinor: '7000', reason: 'ROYALTY' },
      { beneficiaryId: 'mcn_001', ruleId: 'mcn-rule-v1', amountMinor: '2000', reason: 'COMMISSION' },
    ])
    const retainedInsert = f.calls.find(x => x.sql.includes("VALUES ($1,$2,'RETAINED'"))
    expect(retainedInsert?.values).toEqual([
      'cra_mcn_001:retained:1', 'cra_mcn_001', '1000', 'USD',
      'UNALLOCATED_RULE_SHARE_RETAINED', 'order:ord_001',
    ])
  })

  it('returns the original result for an exact idempotent replay', async () => {
    const first = fixture()
    await recordCreatorRevenueAllocationPostgres(first.pool, command)
    const insert = first.calls.find(x => x.sql.includes('INSERT INTO creator_revenue_allocations'))
    const requestHash = String(insert?.values?.[6])
    const replay = fixture({ inserted:false, existing:{allocation_id:'cra_001',settlement_calculation_id:'calc_001',
      request_hash:requestHash,state:'RECORDED'} })
    await expect(recordCreatorRevenueAllocationPostgres(replay.pool, command)).resolves.toMatchObject({
      allocationId:'cra_001', state:'RECORDED', replayed:true,
    })
    expect(replay.calls.at(-1)?.sql).toBe('COMMIT')
    expect(replay.calls.some(x => x.sql.includes('INSERT INTO creator_revenue_allocation_lines'))).toBe(false)
  })

  it('rejects a second allocation for the same source even when its idempotency key differs', async () => {
    const f = fixture({ sourceRows: [{ allocation_id: 'cra_existing', event_type: null }] })
    await expect(recordCreatorRevenueAllocationPostgres(f.pool, {
      ...command, allocationId: 'cra_duplicate', idempotencyKey: 'different-idempotency-key',
    })).rejects.toMatchObject({ code: 'SOURCE_ALREADY_ALLOCATED', status: 409 })
    expect(f.calls.some(call => call.sql.includes('pg_advisory_xact_lock'))).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.calls.some(call => call.sql.includes('INSERT INTO creator_revenue_allocation_lines'))).toBe(false)
  })

  it('rejects invalid allocation conservation before opening a database transaction', async () => {
    const f = fixture()
    const invalid = { ...command, snapshot:{ ...snapshot, payableBaseMinor:'10001' } }
    await expect(recordCreatorRevenueAllocationPostgres(f.pool, invalid)).rejects.toBeInstanceOf(CreatorRevenueAllocationError)
    expect(f.calls).toHaveLength(0)
  })

  it('rejects a source identity that does not match the authoritative basis snapshot', async () => {
    const f = fixture()
    await expect(recordCreatorRevenueAllocationPostgres(f.pool,{...command,sourceId:'another_order'}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED'})
    await expect(recordCreatorRevenueAllocationPostgres(f.pool,{...command,sourceType:'PAYMENT'} as never))
      .rejects.toMatchObject({code:'VALIDATION_FAILED'})
    expect(f.calls).toHaveLength(0)
  })

  it('rolls back all rows when a detail insert fails', async () => {
    const f = fixture({failAt:'INSERT INTO creator_revenue_allocation_lines'})
    await expect(recordCreatorRevenueAllocationPostgres(f.pool, command)).rejects.toMatchObject({code:'PERSISTENCE_FAILED'})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })

  it('does not write financial records for unsupported or mismatched source identity', async () => {
    const f = fixture()
    await expect(recordCreatorRevenueAllocationPostgres(f.pool,{...command,sourceReference:'order:other'}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED'})
    expect(f.calls).toHaveLength(0)
  })
})
