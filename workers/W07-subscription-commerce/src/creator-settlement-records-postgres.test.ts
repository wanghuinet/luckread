import { describe, expect, it, vi } from 'vitest'
import {
  CreatorSettlementRecordError,
  recordCreatorSettlementReconciliationPostgres,
  recordCreatorSettlementStatementPostgres,
} from './creator-settlement-records-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

function fixture(options:{insertRows?:Record<string,unknown>[];priorRows?:Record<string,unknown>[];insertError?:{code:string}}={}) {
  const calls:string[]=[]
  const client={
    async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string) {
      calls.push(sql)
      if(sql.startsWith('INSERT INTO creator_settlement_statements') || sql.startsWith('INSERT INTO creator_settlement_reconciliations')) {
        if(options.insertError) throw options.insertError
        const rows=options.insertRows??[{statement_id:'statement_001',reconciliation_id:'reconciliation_001'}]
        return {rows:rows as unknown as Row[],rowCount:rows.length}
      }
      if(sql.startsWith('SELECT currency,net_amount_minor FROM creator_settlement_statements')) return {rows:[{currency:'USD',net_amount_minor:'9250'}] as unknown as Row[],rowCount:1}
      if(sql.startsWith('SELECT statement_id,statement_version,request_hash')) return {rows:(options.priorRows??[]) as unknown as Row[],rowCount:(options.priorRows??[]).length}
      if(sql.startsWith('SELECT reconciliation_id,request_hash')) return {rows:(options.priorRows??[]) as unknown as Row[],rowCount:(options.priorRows??[]).length}
      return {rows:[] as Row[],rowCount:0}
    },
    release:vi.fn(),
  }
  return {pool:{connect:async()=>client} as unknown as W07WebhookPostgresPool,calls,client}
}
async function requestHash(value:unknown):Promise<string>{
  const canonical=(v:unknown):string=>v===undefined?'null':v===null||typeof v!=='object'?(JSON.stringify(v)??'null'):Array.isArray(v)?'['+v.map(canonical).join(',')+']':'{'+Object.keys(v as object).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}'
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value))))
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')
}
const statement={
  statementId:'statement_001',statementVersion:1,licenseId:'license_001',
  periodStart:'2026-11-01T00:00:00.000Z',periodEnd:'2026-12-01T00:00:00.000Z',reportingPeriod:'MONTHLY' as const,
  reportRefs:['report_001'],calculationRefs:['calc_001'],allocationRefs:['alloc_001'],currency:'USD',
  grossAmountMinor:'10000',royaltyAmountMinor:'7000',commissionAmountMinor:'500',serviceFeeAmountMinor:'250',
  taxReference:null,adjustmentAmountMinor:'0',netAmountMinor:'9250',
  componentsSnapshot:[{component:'ROYALTY',amountMinor:'7000'}],
  agreementVersion:'agreement-v1',licenseVersion:'license-v1',pricingVersion:'pricing-v1',
  calculationVersion:'calculation-v1',calculatedAt:'2026-12-01T00:00:00.000Z',idempotencyKey:'statement-idem-1',
}
const reconciliation={
  reconciliationId:'reconciliation_001',statementId:'statement_001',statementVersion:1,
  allocationRefs:['alloc_001'],ledgerTransactionRefs:['ledger_tx_001'],result:'MATCHED' as const,
  variances:[],expectedAmountMinor:'9250',observedAmountMinor:'9250',currency:'USD',
  algorithmVersion:'reconciliation-v1',idempotencyKey:'reconciliation-idem-1',
  reconciledAt:'2026-12-01T00:01:00.000Z',
}
describe('PAY-007 immutable creator settlement records',()=>{
  it('records a statement snapshot with integer minor units and version provenance',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementStatementPostgres(f.pool,statement)).resolves.toEqual({
      id:'statement_001',state:'RECORDED',replayed:false,
    })
    expect(f.calls[0]).toBe('BEGIN')
    expect(f.calls[1]).toContain('INSERT INTO creator_settlement_statements')
    expect(f.calls.at(-1)).toBe('COMMIT')
    expect(f.calls.some(sql=>/\b(UPDATE|DELETE)\b/i.test(sql))).toBe(false)
  })
  it('replays an exact statement idempotently',async()=>{
    const f=fixture({insertRows:[],priorRows:[{statement_id:'statement_001',statement_version:1,request_hash:await requestHash(statement)}]})
    const result=await recordCreatorSettlementStatementPostgres(f.pool,statement)
    expect(result.replayed).toBe(true)
  })
  it('rejects changed statement payload under the same idempotency key',async()=>{
    const f=fixture({insertRows:[],priorRows:[{statement_id:'statement_001',statement_version:1,request_hash:'0'.repeat(64)}]})
    await expect(recordCreatorSettlementStatementPostgres(f.pool,statement))
      .rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT',status:409})
    expect(f.calls.at(-1)).toBe('ROLLBACK')
  })
  it('does not infer a net formula or accept floating point amounts',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementStatementPostgres(f.pool,{...statement,grossAmountMinor:10000 as unknown as string}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.calls).toEqual([])
  })
  it('records a MATCHED reconciliation only when amount and variance evidence agree',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,reconciliation)).resolves.toEqual({
      id:'reconciliation_001',state:'RECORDED',replayed:false,
    })
    expect(f.calls[2]).toContain('INSERT INTO creator_settlement_reconciliations')
  })
  it('rejects a MATCHED result without Allocation and Ledger evidence references',async()=>{ 
    const f=fixture()
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,{...reconciliation,allocationRefs:[],ledgerTransactionRefs:[]}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.calls).toEqual([])
  })
  it('rejects reconciliation when its currency differs from the statement',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,{...reconciliation,currency:'EUR'}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.calls).toContain('ROLLBACK')
  })
  it('rejects reconciliation when expected amount differs from statement net amount',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,{...reconciliation,expectedAmountMinor:'9000',observedAmountMinor:'9000'}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.calls).toContain('ROLLBACK')
  })
  it('rejects a MATCHED result with differing amounts',async()=>{
    const f=fixture()
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,{...reconciliation,observedAmountMinor:'9249'}))
      .rejects.toMatchObject({code:'VALIDATION_FAILED',status:400})
    expect(f.calls).toEqual([])
  })
  it('maps missing statement references to not found',async()=>{
    const f=fixture({insertError:{code:'23503'}})
    await expect(recordCreatorSettlementReconciliationPostgres(f.pool,reconciliation))
      .rejects.toMatchObject({code:'STATEMENT_NOT_FOUND',status:404})
  })
})
