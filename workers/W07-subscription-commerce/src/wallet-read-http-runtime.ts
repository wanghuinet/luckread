import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

type WalletRow = { account_id:string;currency:string;status:string;status_version:string|number;balance_minor:string;created_at:Date|string;updated_at:Date|string }
type EntryRow = { entry_id:string;transaction_id:string;transaction_type:string;direction:'DEBIT'|'CREDIT';amount_minor:string;currency:string;source_type:string;source_id:string;occurred_at:Date|string;posted_at:Date|string;sequence_no:number }
type Cursor = { occurredAt:string;transactionId:string;sequenceNo:number }
const iso=(value:Date|string)=>new Date(value).toISOString()
const encode=(value:Cursor)=>btoa(JSON.stringify(value)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'')
function decode(value:string|null):Cursor|null{
 if(value===null)return null
 if(value.length>512||!/^[A-Za-z0-9_-]+$/.test(value))throw new TypeError('WALLET_CURSOR_INVALID')
 try{
  const raw=value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4)
  const v:unknown=JSON.parse(atob(raw))
  if(!v||typeof v!=='object'||Array.isArray(v))throw new Error()
  const x=v as Record<string,unknown>
  if(typeof x.occurredAt!=='string'||!Number.isFinite(Date.parse(x.occurredAt))||typeof x.transactionId!=='string'||!x.transactionId||x.transactionId.length>128||typeof x.sequenceNo!=='number'||!Number.isSafeInteger(x.sequenceNo)||x.sequenceNo<1)throw new Error()
  return {occurredAt:new Date(x.occurredAt).toISOString(),transactionId:x.transactionId,sequenceNo:x.sequenceNo}
 }catch{throw new TypeError('WALLET_CURSOR_INVALID')}
}

/** List the authenticated user's USER wallets so clients can discover opaque wallet IDs. */
export async function listOwnedWalletsPostgres(pool:W07WebhookPostgresPool,ownerId:string){
 const result=await pool.query<WalletRow>(
  "SELECT a.account_id,a.currency,a.status,a.status_version,p.balance_minor::text AS balance_minor,a.created_at,a.updated_at FROM wallet_accounts a INNER JOIN wallet_balance_projections p ON p.account_id=a.account_id WHERE a.owner_type='USER' AND a.owner_id=$1 ORDER BY a.currency ASC,a.account_id ASC",
  [ownerId])
 return result.rows.map(row=>{
  const version=Number(row.status_version)
  if(!Number.isSafeInteger(version)||version<1||!/^[A-Z]{3}$/.test(row.currency)||!['ACTIVE','FROZEN','SUSPENDED','CLOSED'].includes(row.status)||! /^-?\d+$/.test(row.balance_minor))throw new Error('WALLET_READ_RECORD_INVALID')
  return {walletId:row.account_id,currency:row.currency,status:row.status,balanceMinor:row.balance_minor,version,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)}
 })
}

/** Read only a USER wallet owned by the authenticated principal; walletId is never an ownership claim. */
export async function getOwnedWalletPostgres(pool:W07WebhookPostgresPool,ownerId:string,walletId:string){
 const result=await pool.query<WalletRow>(
  "SELECT a.account_id,a.currency,a.status,a.status_version,p.balance_minor::text AS balance_minor,a.created_at,a.updated_at FROM wallet_accounts a INNER JOIN wallet_balance_projections p ON p.account_id=a.account_id WHERE a.account_id=$1 AND a.owner_type='USER' AND a.owner_id=$2 LIMIT 1",
  [walletId,ownerId])
 const row=result.rows[0];if(!row)return null
 const version=Number(row.status_version)
 if(!Number.isSafeInteger(version)||version<1||!/^[A-Z]{3}$/.test(row.currency)||!['ACTIVE','FROZEN','SUSPENDED','CLOSED'].includes(row.status)||! /^-?\d+$/.test(row.balance_minor))throw new Error('WALLET_READ_RECORD_INVALID')
 return {walletId:row.account_id,currency:row.currency,status:row.status,balanceMinor:row.balance_minor,version,createdAt:iso(row.created_at),updatedAt:iso(row.updated_at)}
}

/** Cursor-paginated posted ledger entries, with ownership rechecked in the same SQL query. */
export async function listOwnedWalletTransactionsPostgres(pool:W07WebhookPostgresPool,ownerId:string,walletId:string,cursorValue:string|null){
 const cursor=decode(cursorValue),values:unknown[]=[walletId,ownerId];let cursorSql=''
 if(cursor){values.push(cursor.occurredAt,cursor.transactionId,cursor.sequenceNo);cursorSql=' AND (t.occurred_at,t.transaction_id,e.sequence_no) < ($3::timestamptz,$4::text,$5::integer)'}
 values.push(51)
 const result=await pool.query<EntryRow>(
  "SELECT e.entry_id,e.transaction_id,t.transaction_type,e.direction,e.amount_minor::text AS amount_minor,e.currency,e.source_type,e.source_id,t.occurred_at,t.posted_at,e.sequence_no FROM wallet_accounts a INNER JOIN ledger_entries e ON e.account_id=a.account_id INNER JOIN ledger_transactions t ON t.transaction_id=e.transaction_id WHERE a.account_id=$1 AND a.owner_type='USER' AND a.owner_id=$2 AND t.status='POSTED'"+cursorSql+
  ' ORDER BY t.occurred_at DESC,t.transaction_id DESC,e.sequence_no DESC LIMIT $'+values.length,values)
 const hasMore=result.rows.length>50,rows=result.rows.slice(0,50)
 const items=rows.map(row=>({entryId:row.entry_id,transactionId:row.transaction_id,transactionType:row.transaction_type,direction:row.direction,amountMinor:row.amount_minor,currency:row.currency,sourceType:row.source_type,sourceId:row.source_id,occurredAt:iso(row.occurred_at),postedAt:iso(row.posted_at)}))
 const last=rows.at(-1)
 return {items,nextCursor:hasMore&&last?encode({occurredAt:iso(last.occurred_at),transactionId:last.transaction_id,sequenceNo:last.sequence_no}):null}
}

export async function handleWalletReadRequest(request:Request,ownerId:string,pool:W07WebhookPostgresPool):Promise<Response|null>{
 const pathname=new URL(request.url).pathname
 if(pathname==='/wallets'){
  if(request.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}})
  try{
   const wallets=await listOwnedWalletsPostgres(pool,ownerId)
   return Response.json({data:{wallets},requestId:'req_'+crypto.randomUUID().replaceAll('-','')},{headers:{'cache-control':'no-store'}})
  }catch{
   return Response.json({error:{code:'SERVICE_UNAVAILABLE',message:'Wallet list unavailable',details:{}},requestId:'req_'+crypto.randomUUID().replaceAll('-','')},{status:503,headers:{'cache-control':'no-store'}})
  }
 }
 const match=/^\/wallets\/([A-Za-z0-9][A-Za-z0-9._:-]{0,127})(?:\/transactions)?$/.exec(pathname)
 if(!match)return null
 if(request.method!=='GET')return new Response(null,{status:405,headers:{Allow:'GET'}})
 const walletId=match[1]!
 try{
  const wallet=await getOwnedWalletPostgres(pool,ownerId,walletId)
  if(!wallet)return Response.json({error:{code:'RESOURCE_NOT_FOUND',message:'Wallet not found',details:{}},requestId:'req_'+crypto.randomUUID().replaceAll('-','')},{status:404,headers:{'cache-control':'no-store'}})
  const requestId='req_'+crypto.randomUUID().replaceAll('-','')
  if(pathname.endsWith('/transactions')){
   const result=await listOwnedWalletTransactionsPostgres(pool,ownerId,walletId,new URL(request.url).searchParams.get('cursor'))
   return Response.json({data:{walletId,...result},requestId},{headers:{'cache-control':'no-store'}})
  }
  return Response.json({data:wallet,requestId},{headers:{'cache-control':'no-store'}})
 }catch(error){
  const invalid=error instanceof TypeError&&error.message==='WALLET_CURSOR_INVALID'
  return Response.json({error:{code:invalid?'VALIDATION_FAILED':'SERVICE_UNAVAILABLE',message:invalid?'Wallet cursor is invalid':'Wallet read unavailable',details:{}},requestId:'req_'+crypto.randomUUID().replaceAll('-','')},{status:invalid?400:503,headers:{'cache-control':'no-store'}})
 }
}
