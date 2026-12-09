import {describe,expect,it,vi} from 'vitest'
import type {W07WebhookPostgresPool} from './payment-webhook-database-postgres.js'
import {getOwnedWalletPostgres,handleWalletReadRequest,listOwnedWalletTransactionsPostgres,listOwnedWalletsPostgres} from './wallet-read-http-runtime.js'
function fixture(query:(sql:string,values?:unknown[])=>unknown){
 const calls:Array<{sql:string;values?:unknown[]}>=[]
 const pool={query:vi.fn(async(sql:string,values?:unknown[])=>{calls.push({sql,values});return query(sql,values)}),connect:vi.fn()} as unknown as W07WebhookPostgresPool
 return {pool,calls}
}
describe('W07 owned wallet read',()=>{
 it('lists only the authenticated principal USER wallets in deterministic order',async()=>{
  const f=fixture(()=>({rows:[{account_id:'acct_user_1',currency:'USD',status:'ACTIVE',status_version:'1',balance_minor:'500',created_at:'2026-12-01T00:00:00.000Z',updated_at:'2026-12-01T00:00:00.000Z'}],rowCount:1}))
  await expect(listOwnedWalletsPostgres(f.pool,'user_1')).resolves.toMatchObject([{walletId:'acct_user_1',currency:'USD',balanceMinor:'500'}])
  expect(f.calls[0]?.sql).toContain("a.owner_type='USER' AND a.owner_id=$1")
  expect(f.calls[0]?.sql).toContain('ORDER BY a.currency ASC,a.account_id ASC')
  expect(f.calls[0]?.values).toEqual(['user_1'])
 })
 it('binds wallet ownership to the authenticated user',async()=>{
  const f=fixture(()=>({rows:[{account_id:'acct_user_1',currency:'USD',status:'ACTIVE',status_version:'2',balance_minor:'1250',created_at:'2026-12-01T00:00:00.000Z',updated_at:'2026-12-02T00:00:00.000Z'}],rowCount:1}))
  await expect(getOwnedWalletPostgres(f.pool,'user_1','acct_user_1')).resolves.toMatchObject({walletId:'acct_user_1',balanceMinor:'1250',version:2})
  expect(f.calls[0]?.sql).toContain("a.owner_type='USER' AND a.owner_id=$2")
  expect(f.calls[0]?.values).toEqual(['acct_user_1','user_1'])
 })
 it('does not disclose another principal wallet',async()=>{
  const f=fixture(()=>({rows:[],rowCount:0}))
  await expect(getOwnedWalletPostgres(f.pool,'user_a','acct_user_b')).resolves.toBeNull()
 })
 it('returns only posted entries and stable keyset pagination',async()=>{
  const f=fixture(()=>({rows:[{entry_id:'le_1',transaction_id:'lt_1',transaction_type:'SALE',direction:'CREDIT',amount_minor:'1250',currency:'USD',source_type:'ORDER',source_id:'ord_1',occurred_at:'2026-12-01T00:00:00.000Z',posted_at:'2026-12-01T00:00:01.000Z',sequence_no:1}],rowCount:1}))
  const result=await listOwnedWalletTransactionsPostgres(f.pool,'user_1','acct_user_1',null)
  expect(result.items).toHaveLength(1);expect(result.nextCursor).toBeNull()
  expect(f.calls[0]?.sql).toContain("t.status='POSTED'")
  expect(f.calls[0]?.sql).toContain('ORDER BY t.occurred_at DESC,t.transaction_id DESC,e.sequence_no DESC')
 })
 it('rejects malformed cursors before querying',async()=>{
  const f=fixture(()=>({rows:[],rowCount:0}))
  await expect(listOwnedWalletTransactionsPostgres(f.pool,'user_1','acct_user_1','bad')).rejects.toThrow('WALLET_CURSOR_INVALID')
  expect(f.calls).toHaveLength(0)
 })
})


describe('W07 wallet read HTTP boundary',()=>{
 const walletRow={account_id:'acct_user_1',currency:'USD',status:'ACTIVE',status_version:'1',balance_minor:'500',created_at:'2026-12-01T00:00:00.000Z',updated_at:'2026-12-01T00:00:00.000Z'}
 it('returns an indistinguishable no-store 404 for a wallet not owned by the principal',async()=>{
  const f=fixture(()=>({rows:[],rowCount:0}))
  const response=await handleWalletReadRequest(new Request('https://w07.internal/wallets/acct_other'), 'user_a', f.pool)
  expect(response?.status).toBe(404)
  expect(response?.headers.get('cache-control')).toBe('no-store')
  await expect(response?.json()).resolves.toMatchObject({error:{code:'RESOURCE_NOT_FOUND',message:'Wallet not found'}})
  expect(f.calls[0]?.values).toEqual(['acct_other','user_a'])
 })
 it('rejects non-GET methods before any database access',async()=>{
  const f=fixture(()=>({rows:[],rowCount:0}))
  const response=await handleWalletReadRequest(new Request('https://w07.internal/wallets/acct_user_1',{method:'POST'}), 'user_1', f.pool)
  expect(response?.status).toBe(405)
  expect(response?.headers.get('allow')).toBe('GET')
  expect(f.calls).toHaveLength(0)
 })
 it('rejects malformed transaction cursors with a no-store 400 after ownership is verified',async()=>{
  const f=fixture(sql=>sql.startsWith('SELECT a.account_id')
   ?{rows:[walletRow],rowCount:1}:{rows:[],rowCount:0})
  const response=await handleWalletReadRequest(new Request('https://w07.internal/wallets/acct_user_1/transactions?cursor=bad'), 'user_1', f.pool)
  expect(response?.status).toBe(400)
  expect(response?.headers.get('cache-control')).toBe('no-store')
  await expect(response?.json()).resolves.toMatchObject({error:{code:'VALIDATION_FAILED'}})
  expect(f.calls).toHaveLength(1)
 })
 it('fails closed with no-store 503 when the wallet store is unavailable',async()=>{
  const f=fixture(()=>{throw new Error('database unavailable')})
  const response=await handleWalletReadRequest(new Request('https://w07.internal/wallets'), 'user_1', f.pool)
  expect(response?.status).toBe(503)
  expect(response?.headers.get('cache-control')).toBe('no-store')
  await expect(response?.json()).resolves.toMatchObject({error:{code:'SERVICE_UNAVAILABLE'}})
 })
 it('returns a bounded no-store wallet list for GET',async()=>{
  const f=fixture(()=>({rows:[walletRow],rowCount:1}))
  const response=await handleWalletReadRequest(new Request('https://w07.internal/wallets'), 'user_1', f.pool)
  expect(response?.status).toBe(200)
  expect(response?.headers.get('cache-control')).toBe('no-store')
  await expect(response?.json()).resolves.toMatchObject({data:{wallets:[{walletId:'acct_user_1',balanceMinor:'500'}]}})
  expect(f.calls[0]?.values).toEqual(['user_1'])
 })
})

it('rejects malformed wallet projection data instead of returning an untrusted balance',async()=>{
 const f=fixture(()=>({rows:[{account_id:'acct_user_1',currency:'USD',status:'ACTIVE',status_version:'1',balance_minor:'not-an-integer',created_at:'2026-12-01T00:00:00.000Z',updated_at:'2026-12-01T00:00:00.000Z'}],rowCount:1}))
 await expect(listOwnedWalletsPostgres(f.pool,'user_1')).rejects.toThrow('WALLET_READ_RECORD_INVALID')
})

it('caps wallet history pages at 50 and emits a continuation cursor only when another row exists',async()=>{
 const rows=Array.from({length:51},(_,i)=>({
  entry_id:`le_${i+1}`,transaction_id:`lt_${i+1}`,transaction_type:'SALE',direction:'CREDIT' as const,
  amount_minor:'100',currency:'USD',source_type:'ORDER',source_id:`ord_${i+1}`,
  occurred_at:`2026-12-01T00:00:${String(i).padStart(2,'0')}.000Z`,posted_at:'2026-12-01T00:01:00.000Z',sequence_no:i+1
 }))
 const f=fixture(()=>({rows,rowCount:51}))
 const result=await listOwnedWalletTransactionsPostgres(f.pool,'user_1','acct_user_1',null)
 expect(result.items).toHaveLength(50)
 expect(result.nextCursor).toEqual(expect.any(String))
 expect(f.calls[0]?.sql).toContain('LIMIT $3')
 expect(f.calls[0]?.values).toEqual(['acct_user_1','user_1',51])
})
