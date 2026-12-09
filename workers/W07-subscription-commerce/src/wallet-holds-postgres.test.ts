import { describe,expect,it,vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { captureWalletHold,createWalletHold,releaseWalletHold,reversePostedLedgerTransaction } from './wallet-holds-postgres.js'

function poolFixture(queryHandler:(sql:string,values?:unknown[])=>{rows:Record<string,unknown>[];rowCount:number}){
 const calls:Array<{sql:string;values?:unknown[]}>=[]
 const client={
  async query<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string,values?:unknown[]){
   calls.push({sql,values});const result=queryHandler(sql,values)
   return {rows:result.rows as Row[],rowCount:result.rowCount}
  },release:vi.fn(),
 }
 const pool={connect:async()=>client,query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string,values?:unknown[])=>{
  calls.push({sql,values});const result=queryHandler(sql,values);return {rows:result.rows as Row[],rowCount:result.rowCount}
 }} as unknown as W07WebhookPostgresPool
 return {pool,calls,client}
}

const holdInput={holdId:'hold_001',accountId:'acct_creator_001',sourceType:'PAYOUT',sourceId:'payout_001',
 idempotencyKey:'hold:payout_001',requestHash:'a'.repeat(64),amountMinor:400,currency:'USD',reasonCode:'PAYOUT_REVIEW'}

describe('W07 wallet hold reserve/release/capture lifecycle',()=>{
 it('reserves only available normal-side balance and commits a durable hold',async()=>{
  const f=poolFixture((sql)=>{
   if(sql.startsWith('SELECT hold_id,account_id'))return {rows:[],rowCount:0}
   if(sql.startsWith('SELECT a.account_id'))return {rows:[{account_id:'acct_creator_001',currency:'USD',status:'ACTIVE',balance_minor:'1000'}],rowCount:1}
   if(sql.startsWith('SELECT COALESCE(SUM'))return {rows:[{held_minor:'300'}],rowCount:1}
   if(sql.startsWith('INSERT INTO wallet_holds'))return {rows:[{hold_id:'hold_001'}],rowCount:1}
   return {rows:[],rowCount:1}
  })
  await expect(createWalletHold(f.pool,holdInput)).resolves.toEqual({outcome:'HELD',holdId:'hold_001',amountMinor:'400',currency:'USD'})
  expect(f.calls.some(c=>c.sql.startsWith('SELECT a.account_id')&&c.sql.includes('FOR UPDATE OF a,p'))).toBe(true)
  expect(f.calls.at(-1)?.sql).toBe('COMMIT')
 })

 it('returns ALREADY_HELD when a concurrent duplicate wins while this request waits for the account lock',async()=>{
  let idempotencyLookups=0
  const f=poolFixture(sql=>{
   if(sql.startsWith('SELECT hold_id,account_id')){
    idempotencyLookups++
    if(idempotencyLookups===1)return {rows:[],rowCount:0}
    return {rows:[{hold_id:'hold_001',account_id:'acct_creator_001',source_type:'PAYOUT',source_id:'payout_001',reason_code:'PAYOUT_REVIEW',request_hash:'a'.repeat(64),amount_minor:'400',currency:'USD',status:'HELD'}],rowCount:1}
   }
   if(sql.startsWith('SELECT a.account_id'))return {rows:[{account_id:'acct_creator_001',currency:'USD',status:'ACTIVE',balance_minor:'400'}],rowCount:1}
   if(sql.startsWith('SELECT COALESCE(SUM'))return {rows:[{held_minor:'400'}],rowCount:1}
   return {rows:[],rowCount:1}
  })
  await expect(createWalletHold(f.pool,holdInput)).resolves.toEqual({outcome:'ALREADY_HELD',holdId:'hold_001',amountMinor:'400',currency:'USD'})
  expect(idempotencyLookups).toBe(2)
  expect(f.calls.some(c=>c.sql.startsWith('SELECT COALESCE(SUM'))).toBe(false)
  expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
 })

 it('rejects over-reservation and returns a stable idempotent replay',async()=>{
  const low=poolFixture(sql=>{
   if(sql.startsWith('SELECT hold_id,account_id'))return {rows:[],rowCount:0}
   if(sql.startsWith('SELECT a.account_id'))return {rows:[{account_id:'acct_creator_001',currency:'USD',status:'ACTIVE',balance_minor:'500'}],rowCount:1}
   if(sql.startsWith('SELECT COALESCE(SUM'))return {rows:[{held_minor:'300'}],rowCount:1}
   return {rows:[],rowCount:1}
  })
  await expect(createWalletHold(low.pool,holdInput)).resolves.toMatchObject({outcome:'INSUFFICIENT_AVAILABLE_BALANCE',availableMinor:'200'})
  const replay=poolFixture(sql=>sql.startsWith('SELECT hold_id,account_id')
   ?{rows:[{hold_id:'hold_001',account_id:'acct_creator_001',source_type:'PAYOUT',source_id:'payout_001',reason_code:'PAYOUT_REVIEW',request_hash:'a'.repeat(64),amount_minor:'400',currency:'USD',status:'HELD'}],rowCount:1}
   :{rows:[],rowCount:1})
  await expect(createWalletHold(replay.pool,holdInput)).resolves.toMatchObject({outcome:'ALREADY_HELD',holdId:'hold_001'})
 })

 it('releases a hold exactly once and refuses to release a captured hold',async()=>{
  const f=poolFixture(sql=>sql.startsWith('SELECT status FROM wallet_holds')
   ?{rows:[{status:'HELD'}],rowCount:1}:{rows:[],rowCount:1})
  await expect(releaseWalletHold(f.pool,'hold_001')).resolves.toEqual({outcome:'RELEASED',holdId:'hold_001'})
  expect(f.calls.some(c=>c.sql.startsWith("UPDATE wallet_holds SET status='RELEASED'"))).toBe(true)
  const captured=poolFixture(sql=>sql.startsWith('SELECT status FROM wallet_holds')
   ?{rows:[{status:'CAPTURED'}],rowCount:1}:{rows:[],rowCount:1})
  await expect(releaseWalletHold(captured.pool,'hold_001')).resolves.toEqual({outcome:'HOLD_STATE_CONFLICT',holdId:'hold_001',status:'CAPTURED'})
 })

 it('captures hold, balanced ledger facts and projections in one DB transaction',async()=>{
  const f=poolFixture((sql,values)=>{
   if(sql.startsWith('SELECT account_id,amount_minor'))return {rows:[{account_id:'acct_creator_001',amount_minor:'400',currency:'USD',status:'HELD',capture_transaction_id:null}],rowCount:1}
   if(sql.startsWith('SELECT account_id,normal_balance'))return {rows:[
    {account_id:'acct_creator_001',normal_balance:'CREDIT',status:'ACTIVE'},
    {account_id:'acct_platform_001',normal_balance:'CREDIT',status:'ACTIVE'},
   ],rowCount:2}
   if(sql.startsWith('INSERT INTO ledger_transactions'))return {rows:[{transaction_id:'ltx_capture_001'}],rowCount:1}
   if(sql.startsWith('UPDATE wallet_balance_projections'))return {rows:[{account_id:String(values?.[0])}],rowCount:1}
   if(sql.startsWith("UPDATE ledger_transactions SET status='POSTED'"))return {rows:[{transaction_id:'ltx_capture_001'}],rowCount:1}
   if(sql.startsWith("UPDATE wallet_holds SET status='CAPTURED'"))return {rows:[{hold_id:'hold_001'}],rowCount:1}
   return {rows:[],rowCount:1}
  })
  const posting={transactionId:'ltx_capture_001',transactionType:'PAYOUT_CAPTURE',sourceType:'PAYOUT',sourceId:'payout_001',
   idempotencyKey:'payout:payout_001:capture',requestHash:'b'.repeat(64),currency:'USD',occurredAt:'2026-12-09T00:00:00.000Z',
   lines:[{accountId:'acct_creator_001',direction:'DEBIT' as const,amountMinor:400},{accountId:'acct_platform_001',direction:'CREDIT' as const,amountMinor:400}]}
  await expect(captureWalletHold(f.pool,'hold_001',posting)).resolves.toEqual({outcome:'CAPTURED',holdId:'hold_001',transactionId:'ltx_capture_001'})
  const sql=f.calls.map(c=>c.sql)
  expect(sql.indexOf('BEGIN')).toBe(0)
  expect(sql.some(s=>s.startsWith('INSERT INTO ledger_entries'))).toBe(true)
  expect(sql.some(s=>s.startsWith('UPDATE wallet_balance_projections'))).toBe(true)
  expect(sql.some(s=>s.startsWith("UPDATE wallet_holds SET status='CAPTURED'"))).toBe(true)
  expect(sql.at(-1)).toBe('COMMIT')
 })

 it('fails closed when capture does not match the reserved amount',async()=>{
  const f=poolFixture(sql=>{
   if(sql.startsWith('SELECT account_id,amount_minor'))return {rows:[{account_id:'acct_creator_001',amount_minor:'400',currency:'USD',status:'HELD'}],rowCount:1}
   if(sql.startsWith('SELECT account_id,normal_balance'))return {rows:[{account_id:'acct_creator_001',normal_balance:'CREDIT',status:'ACTIVE'}],rowCount:1}
   return {rows:[],rowCount:1}
  })
  const posting={transactionId:'ltx_capture_bad',transactionType:'PAYOUT_CAPTURE',sourceType:'PAYOUT',sourceId:'payout_001',
   idempotencyKey:'payout:payout_001:capture-bad',requestHash:'c'.repeat(64),currency:'USD',occurredAt:'2026-12-09T00:00:00.000Z',
   lines:[{accountId:'acct_creator_001',direction:'DEBIT' as const,amountMinor:399},{accountId:'acct_platform_001',direction:'CREDIT' as const,amountMinor:399}]}
  await expect(captureWalletHold(f.pool,'hold_001',posting)).rejects.toThrow('WALLET_HOLD_CAPTURE_AMOUNT_MISMATCH')
  expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
 })
})

describe('W07 compensating ledger reversal',()=>{
 it('posts exact opposite entries linked to the original transaction',async()=>{
  const calls:Array<{sql:string;values?:unknown[]}>=[]
  const client={async query<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string,values?:unknown[]){
   calls.push({sql,values})
   if(sql.startsWith('INSERT INTO ledger_transactions'))return {rows:[{transaction_id:'ltx_reverse_001'}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('UPDATE wallet_balance_projections'))return {rows:[{account_id:String(values?.[0])}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('SELECT account_id,currency,status,normal_balance'))return {rows:[
    {account_id:'acct_debit',currency:'USD',status:'ACTIVE',normal_balance:'DEBIT'},
    {account_id:'acct_credit',currency:'USD',status:'CLOSED',normal_balance:'CREDIT'},
   ] as unknown as Row[],rowCount:2}
   return {rows:[],rowCount:1}
  },release:vi.fn()}
  const pool={connect:async()=>client,query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string,values?:unknown[])=>{
   calls.push({sql,values})
   if(sql.startsWith('SELECT transaction_type'))return {rows:[{transaction_type:'SALE',source_type:'ORDER',source_id:'order_1',currency:'USD',status:'POSTED'}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE reversal_of'))return {rows:[],rowCount:0}
   if(sql.startsWith('SELECT account_id,direction,amount_minor'))return {rows:[
    {account_id:'acct_debit',direction:'DEBIT',amount_minor:'500'},
    {account_id:'acct_credit',direction:'CREDIT',amount_minor:'500'},
   ] as unknown as Row[],rowCount:2}
   return {rows:[],rowCount:0}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_original_001','ltx_reverse_001','d'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .resolves.toEqual({outcome:'POSTED',transactionId:'ltx_reverse_001'})
  const insert=calls.find(c=>c.sql.startsWith('INSERT INTO ledger_transactions'))
  expect(insert?.sql).toContain('reversal_of_transaction_id')
  expect(insert?.values?.[8]).toBe('ltx_original_001')
  const entries=calls.filter(c=>c.sql.startsWith('INSERT INTO ledger_entries'))
  expect(entries.map(e=>e.values?.[4])).toEqual(['CREDIT','DEBIT'])
 })
})


describe('W07 compensating ledger reversal rejection paths',()=>{
 it('rejects an original transaction that is not POSTED before reading entries',async()=>{
  const calls:string[]=[]
  const pool={query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string)=>{
   calls.push(sql)
   if(sql.startsWith('SELECT transaction_type'))return {rows:[{transaction_type:'SALE',source_type:'ORDER',source_id:'order_2',currency:'USD',status:'POSTING'}] as unknown as Row[],rowCount:1}
   return {rows:[],rowCount:0}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_pending_001','ltx_reverse_002','e'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .rejects.toThrow('LEDGER_REVERSAL_ORIGINAL_NOT_POSTED')
  expect(calls).toHaveLength(1)
  expect(calls[0]).toContain('FROM ledger_transactions WHERE transaction_id')
 })
 it('rejects a posted original without at least two immutable entries',async()=>{
  const calls:string[]=[]
  const pool={query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string)=>{
   calls.push(sql)
   if(sql.startsWith('SELECT transaction_type'))return {rows:[{transaction_type:'SALE',source_type:'ORDER',source_id:'order_3',currency:'USD',status:'POSTED'}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE reversal_of'))
    return {rows:[],rowCount:0}
   if(sql.startsWith('SELECT account_id,direction,amount_minor'))
    return {rows:[{account_id:'acct_debit',direction:'DEBIT',amount_minor:'500'}] as unknown as Row[],rowCount:1}
   return {rows:[],rowCount:0}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_incomplete_001','ltx_reverse_003','f'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .rejects.toThrow('LEDGER_REVERSAL_ORIGINAL_ENTRIES_MISSING')
  expect(calls).toHaveLength(3)
 })
})


 it('rejects a missing original transaction without attempting a reversal lookup',async()=>{
  const calls:string[]=[]
  const pool={query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string)=>{
   calls.push(sql)
   return {rows:[],rowCount:0} as unknown as {rows:Row[];rowCount:number}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_missing_001','ltx_reverse_004','a'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .rejects.toThrow('LEDGER_REVERSAL_ORIGINAL_NOT_POSTED')
  expect(calls).toHaveLength(1)
 })
 it('returns ALREADY_POSTED for the exact existing reversal request',async()=>{
  const calls:string[]=[]
  const pool={query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string)=>{
   calls.push(sql)
   if(sql.startsWith('SELECT transaction_type'))return {rows:[{transaction_type:'SALE',source_type:'ORDER',source_id:'order_4',currency:'USD',status:'POSTED'}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE reversal_of'))
    return {rows:[{transaction_id:'ltx_reverse_005',request_hash:'b'.repeat(64),status:'POSTED'}] as unknown as Row[],rowCount:1}
   return {rows:[],rowCount:0} as unknown as {rows:Row[];rowCount:number}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_original_005','ltx_reverse_005','b'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .resolves.toEqual({outcome:'ALREADY_POSTED',transactionId:'ltx_reverse_005'})
  expect(calls).toHaveLength(2)
 })
 it('returns IDEMPOTENCY_CONFLICT for a different reversal request against the same original',async()=>{
  const pool={query:async<Row extends Record<string,unknown>=Record<string,unknown>>(sql:string)=>{
   if(sql.startsWith('SELECT transaction_type'))return {rows:[{transaction_type:'SALE',source_type:'ORDER',source_id:'order_5',currency:'USD',status:'POSTED'}] as unknown as Row[],rowCount:1}
   if(sql.startsWith('SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE reversal_of'))
    return {rows:[{transaction_id:'ltx_reverse_006',request_hash:'c'.repeat(64),status:'POSTED'}] as unknown as Row[],rowCount:1}
   return {rows:[],rowCount:0} as unknown as {rows:Row[];rowCount:number}
  }} as unknown as W07WebhookPostgresPool
  await expect(reversePostedLedgerTransaction(pool,'ltx_original_006','ltx_reverse_other','d'.repeat(64),'2026-12-09T00:00:00.000Z'))
   .resolves.toEqual({outcome:'IDEMPOTENCY_CONFLICT',transactionId:'ltx_reverse_006'})
 })
