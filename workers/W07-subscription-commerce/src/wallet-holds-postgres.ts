import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  postBalancedLedgerTransaction,
  validateLedgerPosting,
  type LedgerPostingInput,
  type LedgerPostingResult,
  type LedgerDirection,
} from './ledger-posting-postgres.js'

const validText=(value:unknown,max=255):value is string=>typeof value==='string'&&value.length>0&&value.length<=max&&value.trim()===value&&!/[\u0000-\u001f\u007f]/.test(value)

export type WalletHoldInput=Readonly<{
  holdId:string;accountId:string;sourceType:string;sourceId:string;idempotencyKey:string
  requestHash:string;amountMinor:number;currency:string;reasonCode:string
}>
export type WalletHoldResult=
 | Readonly<{outcome:'HELD'|'ALREADY_HELD';holdId:string;amountMinor:string;currency:string}>
 | Readonly<{outcome:'IDEMPOTENCY_CONFLICT';holdId:string}>
 | Readonly<{outcome:'INSUFFICIENT_AVAILABLE_BALANCE';holdId:string;availableMinor:string}>
 | Readonly<{outcome:'ACCOUNT_UNAVAILABLE';holdId:string}>

function validateHold(input:WalletHoldInput):boolean{
 return validText(input.holdId,128)&&validText(input.accountId,128)&&validText(input.sourceType,64)&&
  validText(input.sourceId,255)&&validText(input.idempotencyKey,128)&&/^[0-9a-f]{64}$/.test(input.requestHash)&&
  Number.isSafeInteger(input.amountMinor)&&input.amountMinor>0&&/^[A-Z]{3}$/.test(input.currency)&&
  /^[A-Z][A-Z0-9_]{1,63}$/.test(input.reasonCode)
}

/** Reserve normal-side available funds without creating or mutating ledger facts. */
export async function createWalletHold(pool:W07WebhookPostgresPool,input:WalletHoldInput):Promise<WalletHoldResult>{
 if(!validateHold(input))throw new TypeError('WALLET_HOLD_INPUT_INVALID')
 const client=await pool.connect()
 try{
  await client.query('BEGIN')
  const existing=await client.query<{hold_id:string;account_id:string;source_type:string;source_id:string;reason_code:string;request_hash:string;amount_minor:string;currency:string;status:string}>(
   'SELECT hold_id,account_id,source_type,source_id,reason_code,request_hash,amount_minor::text,currency,status FROM wallet_holds WHERE idempotency_key=$1 FOR UPDATE',[input.idempotencyKey])
  const prior=existing.rows[0]
  if(prior){
   await client.query('ROLLBACK')
   if(prior.hold_id!==input.holdId||prior.account_id!==input.accountId||prior.source_type!==input.sourceType||prior.source_id!==input.sourceId||prior.reason_code!==input.reasonCode||prior.request_hash!==input.requestHash||prior.amount_minor!==String(input.amountMinor)||prior.currency!==input.currency)
    return {outcome:'IDEMPOTENCY_CONFLICT',holdId:prior.hold_id}
   if(prior.status!=='HELD')return {outcome:'IDEMPOTENCY_CONFLICT',holdId:prior.hold_id}
   return {outcome:'ALREADY_HELD',holdId:prior.hold_id,amountMinor:prior.amount_minor,currency:prior.currency}
  }
  const account=await client.query<{account_id:string;currency:string;status:string;balance_minor:string}>(
   'SELECT a.account_id,a.currency,a.status,p.balance_minor::text AS balance_minor FROM wallet_accounts a JOIN wallet_balance_projections p ON p.account_id=a.account_id WHERE a.account_id=$1 FOR UPDATE OF a,p',[input.accountId])
  const row=account.rows[0]
  if(!row||row.status!=='ACTIVE'||row.currency!==input.currency){
   await client.query('ROLLBACK');return {outcome:'ACCOUNT_UNAVAILABLE',holdId:input.holdId}
  }
  // A concurrent retry may have passed the first idempotency lookup before
  // waiting on the account row lock. Recheck after acquiring that lock so a
  // duplicate returns ALREADY_HELD even when the original hold consumed the
  // remaining available balance.
  const raced=await client.query<{hold_id:string;account_id:string;source_type:string;source_id:string;reason_code:string;request_hash:string;amount_minor:string;currency:string;status:string}>(
   'SELECT hold_id,account_id,source_type,source_id,reason_code,request_hash,amount_minor::text,currency,status FROM wallet_holds WHERE idempotency_key=$1 FOR UPDATE',[input.idempotencyKey])
  const racedHold=raced.rows[0]
  if(racedHold){
   await client.query('ROLLBACK')
   if(racedHold.hold_id!==input.holdId||racedHold.account_id!==input.accountId||racedHold.source_type!==input.sourceType||racedHold.source_id!==input.sourceId||racedHold.reason_code!==input.reasonCode||racedHold.request_hash!==input.requestHash||racedHold.amount_minor!==String(input.amountMinor)||racedHold.currency!==input.currency||racedHold.status!=='HELD')
    return {outcome:'IDEMPOTENCY_CONFLICT',holdId:racedHold.hold_id}
   return {outcome:'ALREADY_HELD',holdId:racedHold.hold_id,amountMinor:racedHold.amount_minor,currency:racedHold.currency}
  }
  const held=await client.query<{held_minor:string}>(
   "SELECT COALESCE(SUM(amount_minor),0)::text AS held_minor FROM wallet_holds WHERE account_id=$1 AND status='HELD'",[input.accountId])
  const available=BigInt(row.balance_minor)-BigInt(held.rows[0]?.held_minor??'0')
  if(available<BigInt(input.amountMinor)){
   await client.query('ROLLBACK');return {outcome:'INSUFFICIENT_AVAILABLE_BALANCE',holdId:input.holdId,availableMinor:available.toString()}
  }
  const inserted=await client.query<{hold_id:string}>(
   "INSERT INTO wallet_holds(hold_id,account_id,source_type,source_id,idempotency_key,request_hash,amount_minor,currency,reason_code,status,status_version,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'HELD',1,now(),now()) ON CONFLICT(idempotency_key) DO NOTHING RETURNING hold_id",
   [input.holdId,input.accountId,input.sourceType,input.sourceId,input.idempotencyKey,input.requestHash,input.amountMinor,input.currency,input.reasonCode])
  if(inserted.rows.length!==1){
   const raced=await client.query<{hold_id:string;request_hash:string;amount_minor:string;currency:string;status:string}>(
    'SELECT hold_id,request_hash,amount_minor::text,currency,status FROM wallet_holds WHERE idempotency_key=$1 FOR UPDATE',[input.idempotencyKey])
   const found=raced.rows[0]
   await client.query('ROLLBACK')
   if(found&&found.hold_id===input.holdId&&found.request_hash===input.requestHash&&found.amount_minor===String(input.amountMinor)&&found.currency===input.currency&&found.status==='HELD')
    return {outcome:'ALREADY_HELD',holdId:found.hold_id,amountMinor:found.amount_minor,currency:found.currency}
   return {outcome:'IDEMPOTENCY_CONFLICT',holdId:found?.hold_id??input.holdId}
  }
  await client.query('COMMIT')
  return {outcome:'HELD',holdId:input.holdId,amountMinor:String(input.amountMinor),currency:input.currency}
 }catch(error){try{await client.query('ROLLBACK')}catch{}throw error}finally{client.release()}
}

export type WalletHoldTransitionResult=
 | Readonly<{outcome:'RELEASED'|'ALREADY_RELEASED';holdId:string}>
 | Readonly<{outcome:'CAPTURED'|'ALREADY_CAPTURED';holdId:string;transactionId:string}>
 | Readonly<{outcome:'HOLD_NOT_FOUND';holdId:string}>
 | Readonly<{outcome:'HOLD_STATE_CONFLICT';holdId:string;status:string}>

/** Release returns reserved funds to available balance; no ledger entry is fabricated. */
export async function releaseWalletHold(pool:W07WebhookPostgresPool,holdId:string):Promise<WalletHoldTransitionResult>{
 if(!validText(holdId,128))throw new TypeError('WALLET_HOLD_ID_INVALID')
 const client=await pool.connect()
 try{
  await client.query('BEGIN')
  const selected=await client.query<{status:string}>('SELECT status FROM wallet_holds WHERE hold_id=$1 FOR UPDATE',[holdId])
  const row=selected.rows[0]
  if(!row){await client.query('ROLLBACK');return {outcome:'HOLD_NOT_FOUND',holdId}}
  if(row.status==='RELEASED'){await client.query('COMMIT');return {outcome:'ALREADY_RELEASED',holdId}}
  if(row.status!=='HELD'){await client.query('ROLLBACK');return {outcome:'HOLD_STATE_CONFLICT',holdId,status:row.status}}
  await client.query("UPDATE wallet_holds SET status='RELEASED',status_version=status_version+1,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond'),terminal_at=clock_timestamp() WHERE hold_id=$1 AND status='HELD'",[holdId])
  await client.query('COMMIT')
  return {outcome:'RELEASED',holdId}
 }catch(error){try{await client.query('ROLLBACK')}catch{}throw error}finally{client.release()}
}

/**
 * Capture is atomic: the hold terminal transition, immutable balanced ledger
 * facts, and balance projections commit or roll back together.
 */
export async function captureWalletHold(
 pool:W07WebhookPostgresPool,holdId:string,posting:LedgerPostingInput,
):Promise<WalletHoldTransitionResult>{
 if(!validText(holdId,128)||!validateLedgerPosting(posting))throw new TypeError('WALLET_HOLD_CAPTURE_INPUT_INVALID')
 const client=await pool.connect()
 try{
  await client.query('BEGIN')
  const selected=await client.query<{account_id:string;amount_minor:string;currency:string;status:string;capture_transaction_id:string|null}>(
   'SELECT account_id,amount_minor::text,currency,status,capture_transaction_id FROM wallet_holds WHERE hold_id=$1 FOR UPDATE',[holdId])
  const hold=selected.rows[0]
  if(!hold){await client.query('ROLLBACK');return {outcome:'HOLD_NOT_FOUND',holdId}}
  if(hold.status==='CAPTURED'&&hold.capture_transaction_id===posting.transactionId){
   const prior=await client.query<{request_hash:string;status:string}>('SELECT request_hash,status FROM ledger_transactions WHERE transaction_id=$1',[posting.transactionId])
   if(prior.rows[0]?.request_hash!==posting.requestHash||prior.rows[0]?.status!=='POSTED')throw new Error('WALLET_HOLD_CAPTURE_REPLAY_CONFLICT')
   await client.query('COMMIT');return {outcome:'ALREADY_CAPTURED',holdId,transactionId:posting.transactionId}
  }
  if(hold.status!=='HELD'){await client.query('ROLLBACK');return {outcome:'HOLD_STATE_CONFLICT',holdId,status:hold.status}}
  if(hold.currency!==posting.currency)throw new Error('WALLET_HOLD_CAPTURE_CURRENCY_MISMATCH')
  const accountRows=await client.query<{account_id:string;normal_balance:LedgerDirection;status:string}>(
   'SELECT account_id,normal_balance,status FROM wallet_accounts WHERE account_id=ANY($1::text[]) ORDER BY account_id FOR UPDATE',
   [[...new Set(posting.lines.map(line=>line.accountId))]])
  const accounts=new Map(accountRows.rows.map(row=>[row.account_id,row]))
  const source=accounts.get(hold.account_id)
  if(!source||source.status!=='ACTIVE')throw new Error('WALLET_HOLD_ACCOUNT_UNAVAILABLE')
  const sourceDirection:LedgerDirection=source.normal_balance==='CREDIT'?'DEBIT':'CREDIT'
  const sourceLines=posting.lines.filter(line=>line.accountId===hold.account_id&&line.direction===sourceDirection)
  const sourceTotal=sourceLines.reduce((sum,line)=>sum+BigInt(line.amountMinor),0n)
  if(sourceLines.length!==1||sourceLines[0].amountMinor!==Number(hold.amount_minor)||sourceTotal!==BigInt(hold.amount_minor)||posting.lines.some(line=>line.accountId===hold.account_id&&line.direction!==sourceDirection))
   throw new Error('WALLET_HOLD_CAPTURE_AMOUNT_MISMATCH')
  if(accounts.size!==new Set(posting.lines.map(line=>line.accountId)).size||posting.lines.some(line=>{
   const account=accounts.get(line.accountId);return !account||account.status!=='ACTIVE'
  }))throw new Error('LEDGER_ACCOUNT_UNAVAILABLE')
  const inserted=await client.query<{transaction_id:string}>(
   "INSERT INTO ledger_transactions(transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id) VALUES($1,$2,$3,$4,$5,$6,$7,'POSTING',$8,now(),$9) ON CONFLICT(idempotency_key) DO NOTHING RETURNING transaction_id",
   [posting.transactionId,posting.transactionType,posting.sourceType,posting.sourceId,posting.idempotencyKey,posting.requestHash,posting.currency,posting.occurredAt,posting.reversalOfTransactionId??null])
  if(inserted.rows.length!==1)throw new Error('WALLET_HOLD_CAPTURE_IDEMPOTENCY_CONFLICT')
  for(let i=0;i<posting.lines.length;i++){
   const line=posting.lines[i]
   await client.query('INSERT INTO ledger_entries(entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now())',
    [posting.transactionId+':'+String(i+1),posting.transactionId,i+1,line.accountId,line.direction,line.amountMinor,posting.currency,posting.sourceType,posting.sourceId])
  }
  const totals=new Map<string,{debit:bigint;credit:bigint;normal:LedgerDirection}>()
  for(const line of posting.lines){
   const account=accounts.get(line.accountId)!
   const total=totals.get(line.accountId)??{debit:0n,credit:0n,normal:account.normal_balance}
   if(line.direction==='DEBIT')total.debit+=BigInt(line.amountMinor);else total.credit+=BigInt(line.amountMinor)
   totals.set(line.accountId,total)
  }
  for(const [accountId,total] of totals){
   const delta=total.normal==='DEBIT'?total.debit-total.credit:total.credit-total.debit
   const projection=await client.query<{account_id:string}>(
    `UPDATE wallet_balance_projections SET debit_total_minor=debit_total_minor+$3,credit_total_minor=credit_total_minor+$4,balance_minor=balance_minor+$5,version=version+1,rebuilt_at=GREATEST(clock_timestamp(),rebuilt_at+interval '1 microsecond') WHERE account_id=$1 AND currency=$2 RETURNING account_id`,
    [accountId,posting.currency,total.debit.toString(),total.credit.toString(),delta.toString()])
   if(projection.rows.length!==1)throw new Error('WALLET_HOLD_CAPTURE_PROJECTION_MISSING')
  }
  const posted=await client.query<{transaction_id:string}>("UPDATE ledger_transactions SET status='POSTED',posted_at=clock_timestamp() WHERE transaction_id=$1 AND status='POSTING' RETURNING transaction_id",[posting.transactionId])
  if(posted.rows.length!==1)throw new Error('WALLET_HOLD_CAPTURE_POSTING_FAILED')
  const terminal=await client.query<{hold_id:string}>("UPDATE wallet_holds SET status='CAPTURED',status_version=status_version+1,capture_transaction_id=$2,updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond'),terminal_at=clock_timestamp() WHERE hold_id=$1 AND status='HELD' RETURNING hold_id",[holdId,posting.transactionId])
  if(terminal.rows.length!==1)throw new Error('WALLET_HOLD_CAPTURE_STATE_CONFLICT')
  await client.query('COMMIT')
  return {outcome:'CAPTURED',holdId,transactionId:posting.transactionId}
 }catch(error){try{await client.query('ROLLBACK')}catch{}throw error}finally{client.release()}
}

/** Full reversal is a new opposite-direction transaction; original facts remain immutable. */
export async function reversePostedLedgerTransaction(
 pool:W07WebhookPostgresPool,originalTransactionId:string,reversalTransactionId:string,
 requestHash:string,occurredAt:string,
):Promise<LedgerPostingResult>{
 if(!validText(originalTransactionId,128)||!validText(reversalTransactionId,128)||! /^[0-9a-f]{64}$/.test(requestHash)||
  !Number.isFinite(Date.parse(occurredAt))||new Date(occurredAt).toISOString()!==occurredAt)
  throw new TypeError('LEDGER_REVERSAL_INPUT_INVALID')

 // Serialize every reversal attempt for one original fact before reading its lifecycle
 // or checking for an existing reversal. A session advisory lock is held across the
 // nested posting transaction, avoiding speculative-insert deadlocks on the partial
 // unique reversal index while preserving the existing atomic ledger posting path.
 const lockClient=await pool.connect()
 let lockAcquired=false
 try{
  await lockClient.query('SELECT pg_advisory_lock(hashtextextended($1, 0))',[originalTransactionId])
  lockAcquired=true
  const original=await lockClient.query<{transaction_type:string;source_type:string;source_id:string;currency:string;status:string}>(
   'SELECT transaction_type,source_type,source_id,currency,status FROM ledger_transactions WHERE transaction_id=$1',[originalTransactionId])
  const txn=original.rows[0]
  if(!txn||txn.status!=='POSTED')throw new Error('LEDGER_REVERSAL_ORIGINAL_NOT_POSTED')
  const prior=await lockClient.query<{transaction_id:string;request_hash:string;status:string}>(
   'SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE reversal_of_transaction_id=$1',[originalTransactionId])
  if(prior.rows[0]){
   if(prior.rows[0].transaction_id===reversalTransactionId&&prior.rows[0].request_hash===requestHash&&prior.rows[0].status==='POSTED')
    return {outcome:'ALREADY_POSTED',transactionId:reversalTransactionId}
   return {outcome:'IDEMPOTENCY_CONFLICT',transactionId:prior.rows[0].transaction_id}
  }
  const entries=await lockClient.query<{account_id:string;direction:LedgerDirection;amount_minor:string}>(
   'SELECT account_id,direction,amount_minor::text FROM ledger_entries WHERE transaction_id=$1 ORDER BY sequence_no',[originalTransactionId])
  if(entries.rows.length<2)throw new Error('LEDGER_REVERSAL_ORIGINAL_ENTRIES_MISSING')
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(originalTransactionId))
  const reversalKey='reversal:'+Array.from(new Uint8Array(digest)).map(v=>v.toString(16).padStart(2,'0')).join('')
  const input:LedgerPostingInput={
   transactionId:reversalTransactionId,transactionType:'REVERSAL',sourceType:'LEDGER_TRANSACTION',
   sourceId:originalTransactionId,idempotencyKey:reversalKey,
   requestHash,currency:txn.currency,occurredAt,reversalOfTransactionId:originalTransactionId,
   lines:entries.rows.map(row=>({accountId:row.account_id,direction:row.direction==='DEBIT'?'CREDIT':'DEBIT',amountMinor:Number(row.amount_minor)})),
  }
  // Reuse the advisory-lock session for the posting transaction. Acquiring a
  // second pool connection here can deadlock a pool configured with max=1 and
  // can starve small pools under concurrent reversal traffic. The lock is
  // session-scoped, so it remains held across BEGIN/COMMIT on this same client.
  const lockedSessionPool:W07WebhookPostgresPool={
   query:(sql,values)=>lockClient.query(sql,values),
   connect:async()=>({query:(sql,values)=>lockClient.query(sql,values),release:()=>undefined}),
  }
  return await postBalancedLedgerTransaction(lockedSessionPool,input)
 }finally{
  if(lockAcquired){
   try{await lockClient.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))',[originalTransactionId])}
   finally{lockClient.release()}
  }else lockClient.release()
 }
}
