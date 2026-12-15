import { describe, expect, it, vi } from 'vitest'
import { getCreatorAllocationStatementPostgres, getCreatorAllocationStatementForBeneficiaryPostgres } from './creator-revenue-settlement-reconciliation-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const header = {
  allocation_id:'alloc_001',settlement_calculation_id:'calc_001',source_type:'ORDER',source_id:'order_001',
  source_reference:'order:order_001',reporting_period:'MONTHLY',currency:'USD',
  calculated_at:'2026-12-01T00:00:00.000Z',agreement_version:'agreement-v1',license_version:'license-v1',
  pricing_version:'pricing-v1',royalty_rule_version:'royalty-v1',commission_rule_version:'commission-v1',
  payable_base_minor:'1000',
}
const lines = [
  {allocation_line_id:'line_creator',line_type:'BENEFICIARY',beneficiary_id:'creator_001',rule_id:'rule_1',
   basis:'NET',amount_minor:'850',currency:'USD',reason:'Creator share',source_reference:'order:order_001'},
  {allocation_line_id:'line_retained',line_type:'RETAINED',beneficiary_id:null,rule_id:null,
   basis:null,amount_minor:'150',currency:'USD',reason:'Retained share',source_reference:'order:order_001'},
]

function fixture(options:{
  header?:Record<string,unknown>|null
  lines?:Record<string,unknown>[]
  lifecycle?:Record<string,unknown>[]
  associations?:Record<string,unknown>[]
}={}) {
  const calls:string[]=[]
  const client={
    async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string) {
      calls.push(sql)
      if(sql.startsWith('SELECT allocation_id,source_type')) {
        const row=options.header===undefined?header:options.header
        return {rows:row?[row as unknown as Row]:[],rowCount:row?1:0}
      }
      if(sql.startsWith('SELECT allocation_id,settlement_calculation_id')) {
        const row=options.header===undefined?header:options.header
        return {rows:row?[row as unknown as Row]:[],rowCount:row?1:0}
      }
      if(sql.startsWith('SELECT allocation_line_id')) {
        const selected=sql.includes('beneficiary_id=$2') ? (options.lines??lines).filter(row=>row.line_type==='BENEFICIARY'&&row.beneficiary_id==='creator_001') : (options.lines??lines)
        return {rows:selected as unknown as Row[],rowCount:selected.length}
      }
      if(sql.startsWith('SELECT event_type,related_allocation_id')) return {rows:(options.lifecycle??[]) as unknown as Row[],rowCount:(options.lifecycle??[]).length}
      if(sql.startsWith('SELECT l.beneficiary_id')) return {rows:(options.associations??[{
        beneficiary_id:'creator_001',currency:'USD',allocation_amount_minor:'850',account_id:'acct_creator_001',
        account_status:'ACTIVE',ledger_net_amount_minor:'850',ledger_transaction_ids:['ltx_001'],
      }]) as unknown as Row[],rowCount:(options.associations??[{}]).length}
      return {rows:[] as Row[],rowCount:0}
    },
    release:vi.fn(),
  }
  return {pool:{connect:async()=>client} as unknown as W07WebhookPostgresPool,calls,client}
}

describe('PAY-007 creator allocation statement and ledger reconciliation',()=>{

  it('returns only the requesting creator beneficiary lines and ledger association', async () => {
    const f=fixture()
    const result=await getCreatorAllocationStatementForBeneficiaryPostgres(f.pool,'alloc_001','creator_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected creator statement')
    expect(result.statement.creatorAmountMinor).toBe('850')
    expect(result.statement.lines).toHaveLength(1)
    expect(result.statement.lines[0]).toMatchObject({beneficiaryId:'creator_001',amountMinor:'850',lineType:'BENEFICIARY'})
    expect(result.statement.ledgerAssociations).toHaveLength(1)
    expect(result.statement.financialStatus).toBe('NOT_SETTLED')
    expect(f.calls.some(sql=>sql.includes('own_line.beneficiary_id=$2'))).toBe(true)
    expect(f.calls.some(sql=>sql.includes('beneficiary_id=$2'))).toBe(true)
    expect(f.calls.some(sql=>sql.includes('beneficiary_id=$4'))).toBe(true)
    expect(f.calls.some(sql=>sql.includes('line_type=\\'RETAINED\\''))).toBe(false)
  })

  it('conceals an allocation from a creator who is not a beneficiary', async () => {
    const f=fixture({header:null})
    await expect(getCreatorAllocationStatementForBeneficiaryPostgres(f.pool,'alloc_001','creator_other'))
      .resolves.toEqual({outcome:'NOT_FOUND',allocationId:'alloc_001'})
    expect(f.calls).toHaveLength(3)
    expect(f.calls[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    expect(f.calls.at(-1)).toBe('COMMIT')
  })


  it('builds a stable statement and matches posted creator payable ledger facts',async()=>{
    const f=fixture()
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.statementId).toBe('creator-allocation:alloc_001')
    expect(result.statement.payableBaseMinor).toBe('1000')
    expect(result.statement.beneficiaryTotalMinor).toBe('850')
    expect(result.statement.retainedTotalMinor).toBe('150')
    expect(result.statement.ledgerAssociations[0]).toMatchObject({
      beneficiaryId:'creator_001',allocationAmountMinor:'850',ledgerNetAmountMinor:'850',
      ledgerTransactionIds:['ltx_001'],status:'MATCHED',
    })
    expect(result.statement.reconciliationStatus).toBe('MATCHED')
    expect(result.statement.financialStatus).toBe('NOT_SETTLED')
  })

  it('reports missing creator payable accounts and mismatched ledger totals without mutating facts',async()=>{
    const f=fixture({associations:[{
      beneficiary_id:'creator_001',currency:'USD',allocation_amount_minor:'850',account_id:null,
      account_status:null,ledger_net_amount_minor:'0',ledger_transaction_ids:[],
    }]})
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.ledgerAssociations[0]?.status).toBe('MISSING_ACCOUNT')
    expect(result.statement.reconciliationStatus).toBe('RECONCILIATION_REQUIRED')
    expect(f.calls[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    expect(f.calls.some(sql=>/^(INSERT|UPDATE|DELETE)\s/i.test(sql))).toBe(false)
    expect(f.calls.at(-1)).toBe('COMMIT')
  })

  it('preserves revoked and rebuilt allocation lifecycle labels',async()=>{
    const f=fixture({lifecycle:[{event_type:'REBUILT',related_allocation_id:'alloc_002'}]})
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.allocationLifecycle).toBe('SUPERSEDED')
    expect(result.statement.relatedAllocationId).toBe('alloc_002')
    expect(result.statement.financialStatus).toBe('NOT_SETTLED')
  })

  it('returns not found without querying dependent facts',async()=>{
    const f=fixture({header:null})
    await expect(getCreatorAllocationStatementPostgres(f.pool,'missing')).resolves.toEqual({
      outcome:'NOT_FOUND',allocationId:'missing',
    })
    expect(f.calls).toEqual([
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
      expect.stringContaining('FROM creator_revenue_allocations WHERE allocation_id=$1'),
      'COMMIT',
    ])
  })

  it('rejects a statement whose stored lines no longer conserve its immutable payable base',async()=>{
    const f=fixture({lines:[{...lines[0],amount_minor:'849'},lines[1]]})
    await expect(getCreatorAllocationStatementPostgres(f.pool,'alloc_001'))
      .rejects.toThrow('CREATOR_ALLOCATION_STATEMENT_CONSERVATION_FAILED')
    expect(f.calls.at(-1)).toBe('ROLLBACK')
  })

  it('reports a posted ledger amount mismatch without coercing it into a settled state',async()=>{
    const f=fixture({associations:[{
      beneficiary_id:'creator_001',currency:'USD',allocation_amount_minor:'850',account_id:'acct_creator_001',
      account_status:'ACTIVE',ledger_net_amount_minor:'849',ledger_transaction_ids:['ltx_001'],
    }]})
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.ledgerAssociations[0]?.status).toBe('AMOUNT_MISMATCH')
    expect(result.statement.reconciliationStatus).toBe('RECONCILIATION_REQUIRED')
    expect(result.statement.financialStatus).toBe('NOT_SETTLED')
    expect(f.calls.some(sql=>sql.includes('e.source_type=$2 AND e.source_id=$3'))).toBe(true)
  })

  it('distinguishes an existing creator payable account with no posted ledger facts',async()=>{
    const f=fixture({associations:[{
      beneficiary_id:'creator_001',currency:'USD',allocation_amount_minor:'850',account_id:'acct_creator_001',
      account_status:'ACTIVE',ledger_net_amount_minor:'0',ledger_transaction_ids:[],
    }]})
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.ledgerAssociations[0]?.status).toBe('NOT_POSTED')
    expect(result.statement.reconciliationStatus).toBe('RECONCILIATION_REQUIRED')
  })

  it('reports zero-net posted ledger transactions as a mismatch, not as unposted',async()=>{
    const f=fixture({associations:[{
      beneficiary_id:'creator_001',currency:'USD',allocation_amount_minor:'850',account_id:'acct_creator_001',
      account_status:'ACTIVE',ledger_net_amount_minor:'0',ledger_transaction_ids:['ltx_credit','ltx_reversal'],
    }]})
    const result=await getCreatorAllocationStatementPostgres(f.pool,'alloc_001')
    expect(result.outcome).toBe('FOUND')
    if(result.outcome!=='FOUND') throw new Error('expected statement')
    expect(result.statement.ledgerAssociations[0]).toMatchObject({
      ledgerNetAmountMinor:'0',
      ledgerTransactionIds:['ltx_credit','ltx_reversal'],
      status:'AMOUNT_MISMATCH',
    })
    expect(result.statement.reconciliationStatus).toBe('RECONCILIATION_REQUIRED')
    expect(result.statement.financialStatus).toBe('NOT_SETTLED')
  })

})
