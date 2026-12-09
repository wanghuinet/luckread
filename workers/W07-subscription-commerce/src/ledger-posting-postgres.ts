import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type LedgerDirection = 'DEBIT' | 'CREDIT'
export type LedgerPostingLine = Readonly<{ accountId: string; direction: LedgerDirection; amountMinor: number }>
export type LedgerPostingInput = Readonly<{
  transactionId: string; transactionType: string; sourceType: string; sourceId: string
  idempotencyKey: string; requestHash: string; currency: string; occurredAt: string
  lines: readonly LedgerPostingLine[]; reversalOfTransactionId?: string
}>
export type LedgerPostingResult =
  | Readonly<{ outcome: 'POSTED' | 'ALREADY_POSTED'; transactionId: string }>
  | Readonly<{ outcome: 'IDEMPOTENCY_CONFLICT'; transactionId: string }>

const validText = (value: unknown, max = 255): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)

export function validateLedgerPosting(input: LedgerPostingInput): boolean {
  if (!validText(input.transactionId, 128) || !validText(input.transactionType, 64) ||
      !validText(input.sourceType, 64) || !validText(input.sourceId, 255) ||
      !validText(input.idempotencyKey, 128) || !/^[0-9a-f]{64}$/.test(input.requestHash) ||
      !/^[A-Z]{3}$/.test(input.currency) || !Number.isFinite(Date.parse(input.occurredAt)) ||
      (input.reversalOfTransactionId !== undefined && (!validText(input.reversalOfTransactionId,128) || input.transactionType !== 'REVERSAL')) ||
      (input.transactionType === 'REVERSAL' && input.reversalOfTransactionId === undefined) ||
      new Date(input.occurredAt).toISOString() !== input.occurredAt ||
      !Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 100) return false
  let debit = 0, credit = 0
  for (const line of input.lines) {
    if (!validText(line.accountId, 128) || (line.direction !== 'DEBIT' && line.direction !== 'CREDIT') ||
        !Number.isSafeInteger(line.amountMinor) || line.amountMinor < 1) return false
    if (line.direction === 'DEBIT') debit += line.amountMinor
    else credit += line.amountMinor
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) return false
  }
  return debit === credit && debit > 0
}

/** Atomically posts balanced immutable facts and updates rebuildable projections. */
export async function postBalancedLedgerTransaction(
  pool: W07WebhookPostgresPool, input: LedgerPostingInput,
): Promise<LedgerPostingResult> {
  if (!validateLedgerPosting(input)) throw new TypeError('LEDGER_POSTING_INPUT_INVALID')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const inserted = await client.query<{ transaction_id: string }>(
      'INSERT INTO ledger_transactions (transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at,reversal_of_transaction_id) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,'POSTING',$8,now(),$9) ON CONFLICT (idempotency_key) DO NOTHING RETURNING transaction_id",
      [input.transactionId,input.transactionType,input.sourceType,input.sourceId,input.idempotencyKey,input.requestHash,input.currency,input.occurredAt,input.reversalOfTransactionId ?? null],
    )
    if (inserted.rows.length === 0) {
      const existing = await client.query<{ transaction_id: string; request_hash: string; status: string; reversal_of_transaction_id: string | null }>(
        'SELECT transaction_id,request_hash,status,reversal_of_transaction_id FROM ledger_transactions WHERE idempotency_key=$1 FOR UPDATE',
        [input.idempotencyKey],
      )
      const row = existing.rows[0]
      if (!row || row.request_hash !== input.requestHash || row.transaction_id !== input.transactionId || (row.reversal_of_transaction_id ?? null) !== (input.reversalOfTransactionId ?? null)) {
        await client.query('ROLLBACK')
        return { outcome: 'IDEMPOTENCY_CONFLICT', transactionId: row?.transaction_id ?? input.transactionId }
      }
      if (row.status !== 'POSTED') throw new Error('LEDGER_EXISTING_TRANSACTION_NOT_POSTED')
      await client.query('COMMIT')
      return { outcome: 'ALREADY_POSTED', transactionId: row.transaction_id }
    }

    const uniqueAccounts = [...new Set(input.lines.map(line => line.accountId))]
    const accounts = await client.query<{ account_id: string; currency: string; status: string; normal_balance: string }>(
      'SELECT account_id,currency,status,normal_balance FROM wallet_accounts WHERE account_id = ANY($1::text[]) ORDER BY account_id FOR UPDATE',
      [uniqueAccounts],
    )
    const accountById = new Map<string, (typeof accounts.rows)[number]>(accounts.rows.map(row => [row.account_id,row]))
    if (accountById.size !== uniqueAccounts.length || input.lines.some(line => {
      const account = accountById.get(line.accountId)
      return !account || account.currency !== input.currency ||
        (account.status !== 'ACTIVE' && input.reversalOfTransactionId === undefined) ||
        !['DEBIT','CREDIT'].includes(account.normal_balance)
    })) throw new Error('LEDGER_ACCOUNT_UNAVAILABLE_OR_CURRENCY_MISMATCH')

    for (let index=0; index<input.lines.length; index++) {
      const line=input.lines[index]
      await client.query(
        'INSERT INTO ledger_entries (entry_id,transaction_id,sequence_no,account_id,direction,amount_minor,currency,source_type,source_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())',
        [input.transactionId + ':' + String(index+1),input.transactionId,index+1,line.accountId,line.direction,line.amountMinor,input.currency,input.sourceType,input.sourceId],
      )
    }
    const totals = new Map<string,{debit:number;credit:number;normal:'DEBIT'|'CREDIT'}>()
    for (const line of input.lines) {
      const account=accountById.get(line.accountId)!
      const current=totals.get(line.accountId) ?? {debit:0,credit:0,normal:account.normal_balance as 'DEBIT'|'CREDIT'}
      if (line.direction==='DEBIT') current.debit+=line.amountMinor
      else current.credit+=line.amountMinor
      totals.set(line.accountId,current)
    }
    for (const [accountId,total] of totals) {
      const delta=total.normal==='DEBIT' ? total.debit-total.credit : total.credit-total.debit
      await client.query(
        'INSERT INTO wallet_balance_projections (account_id,currency,debit_total_minor,credit_total_minor,balance_minor,version,rebuilt_at) VALUES ($1,$2,$3,$4,$5,1,now()) ' +
        'ON CONFLICT (account_id) DO UPDATE SET debit_total_minor=wallet_balance_projections.debit_total_minor+EXCLUDED.debit_total_minor,credit_total_minor=wallet_balance_projections.credit_total_minor+EXCLUDED.credit_total_minor,balance_minor=wallet_balance_projections.balance_minor+EXCLUDED.balance_minor,version=wallet_balance_projections.version+1,rebuilt_at=now()',
        [accountId,input.currency,total.debit,total.credit,delta],
      )
    }
    await client.query("UPDATE ledger_transactions SET status='POSTED',posted_at=now() WHERE transaction_id=$1 AND status='POSTING'",[input.transactionId])
    await client.query('COMMIT')
    return { outcome: 'POSTED', transactionId: input.transactionId }
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally { client.release() }
}


export type WalletAccountInput = Readonly<{
  accountId: string
  ownerType: 'PLATFORM' | 'CREATOR' | 'ORGANIZATION' | 'MCN' | 'USER' | 'PROVIDER'
  ownerId: string
  accountCode: string
  currency: string
  normalBalance: LedgerDirection
}>
export type WalletAccountResult =
  | Readonly<{ outcome: 'CREATED' | 'ALREADY_EXISTS'; accountId: string }>
  | Readonly<{ outcome: 'IDENTITY_CONFLICT'; accountId: string }>

/** Creates one currency-scoped account identity; balances remain ledger-derived. */
export async function createWalletAccount(
  pool: W07WebhookPostgresPool, input: WalletAccountInput,
): Promise<WalletAccountResult> {
  if (!validText(input.accountId,128) ||
      !['PLATFORM','CREATOR','ORGANIZATION','MCN','USER','PROVIDER'].includes(input.ownerType) ||
      !validText(input.ownerId,256) || !validText(input.accountCode,64) ||
      !/^[A-Z]{3}$/.test(input.currency) ||
      (input.normalBalance!=='DEBIT' && input.normalBalance!=='CREDIT')) {
    throw new TypeError('WALLET_ACCOUNT_INPUT_INVALID')
  }
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const inserted=await client.query<{account_id:string}>(
      'INSERT INTO wallet_accounts (account_id,owner_type,owner_id,account_code,currency,normal_balance,status,created_at,updated_at) '+
      "VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE',now(),now()) "+
      'ON CONFLICT (owner_type,owner_id,account_code,currency) DO NOTHING RETURNING account_id',
      [input.accountId,input.ownerType,input.ownerId,input.accountCode,input.currency,input.normalBalance],
    )
    if(inserted.rows.length===0){
      const existing=await client.query<{account_id:string;normal_balance:string}>(
        'SELECT account_id,normal_balance FROM wallet_accounts WHERE owner_type=$1 AND owner_id=$2 AND account_code=$3 AND currency=$4 FOR UPDATE',
        [input.ownerType,input.ownerId,input.accountCode,input.currency],
      )
      const row=existing.rows[0]
      await client.query('ROLLBACK')
      if(!row || row.account_id!==input.accountId || row.normal_balance!==input.normalBalance) return {outcome:'IDENTITY_CONFLICT',accountId:row?.account_id ?? input.accountId}
      return {outcome:'ALREADY_EXISTS',accountId:row.account_id}
    }
    await client.query(
      'INSERT INTO wallet_balance_projections (account_id,currency,debit_total_minor,credit_total_minor,balance_minor,version,rebuilt_at) VALUES ($1,$2,0,0,0,1,clock_timestamp())',
      [input.accountId,input.currency],
    )
    await client.query('COMMIT')
    return {outcome:'CREATED',accountId:input.accountId}
  } catch(error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally { client.release() }
}

export type WalletAccountStatus = 'ACTIVE' | 'FROZEN' | 'SUSPENDED' | 'CLOSED'
export type WalletAccountStatusChangeInput = Readonly<{
  accountId: string
  expectedStatus: WalletAccountStatus
  expectedVersion: number
  nextStatus: WalletAccountStatus
  reasonCode: string
  auditReference: string
}>
export type WalletAccountStatusChangeResult =
  | Readonly<{ outcome:'UPDATED' | 'ALREADY_APPLIED'; accountId:string; status:WalletAccountStatus; version:number }>
  | Readonly<{ outcome:'ACCOUNT_NOT_FOUND'; accountId:string }>
  | Readonly<{ outcome:'STATE_CONFLICT'; accountId:string; currentStatus:WalletAccountStatus; currentVersion:number }>

const walletStatusTransitions: Readonly<Record<WalletAccountStatus, readonly WalletAccountStatus[]>> = {
  ACTIVE:['FROZEN','SUSPENDED','CLOSED'],
  FROZEN:['ACTIVE','SUSPENDED','CLOSED'],
  SUSPENDED:['ACTIVE','CLOSED'],
  CLOSED:[],
}

/**
 * Changes only the controlled wallet-account state. The caller must first obtain
 * a durable W06 audit receipt containing the reason code; W07 persists its reference.
 * Posted ledger facts and balance projections are never modified by this operation.
 */
export async function changeWalletAccountStatus(
  pool: W07WebhookPostgresPool, input: WalletAccountStatusChangeInput,
): Promise<WalletAccountStatusChangeResult> {
  const statuses: readonly string[] = ['ACTIVE','FROZEN','SUSPENDED','CLOSED']
  if (!validText(input.accountId,128) || !statuses.includes(input.expectedStatus) ||
      !statuses.includes(input.nextStatus) || !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 || input.expectedVersion >= Number.MAX_SAFE_INTEGER || !validText(input.reasonCode,64) ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(input.auditReference)) {
    throw new TypeError('WALLET_ACCOUNT_STATUS_INPUT_INVALID')
  }
  if (input.expectedStatus === input.nextStatus ||
      !walletStatusTransitions[input.expectedStatus].includes(input.nextStatus)) {
    throw new TypeError('WALLET_ACCOUNT_STATUS_TRANSITION_INVALID')
  }
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const selected=await client.query<{status:WalletAccountStatus;status_version:string | number;last_status_audit_ref:string|null}>(
      'SELECT status,status_version,last_status_audit_ref FROM wallet_accounts WHERE account_id=$1 FOR UPDATE',
      [input.accountId],
    )
    const current=selected.rows[0]
    if(!current){
      await client.query('ROLLBACK')
      return {outcome:'ACCOUNT_NOT_FOUND',accountId:input.accountId}
    }
    const currentVersion=Number(current.status_version)
    if(!Number.isSafeInteger(currentVersion) || currentVersion<1) throw new Error('WALLET_ACCOUNT_STATUS_VERSION_INVALID')
    if(current.status===input.nextStatus && current.last_status_audit_ref===input.auditReference &&
       currentVersion===input.expectedVersion+1){
      await client.query('COMMIT')
      return {outcome:'ALREADY_APPLIED',accountId:input.accountId,status:current.status,version:currentVersion}
    }
    if(current.status!==input.expectedStatus || currentVersion!==input.expectedVersion){
      await client.query('ROLLBACK')
      return {outcome:'STATE_CONFLICT',accountId:input.accountId,currentStatus:current.status,currentVersion}
    }
    const updated=await client.query<{status:WalletAccountStatus;status_version:string | number}>(
      'UPDATE wallet_accounts SET status=$2,status_version=status_version+1,last_status_audit_ref=$3,updated_at=GREATEST(clock_timestamp(),updated_at+interval \'1 microsecond\') WHERE account_id=$1 AND status=$4 AND status_version=$5 RETURNING status,status_version',
      [input.accountId,input.nextStatus,input.auditReference,input.expectedStatus,input.expectedVersion],
    )
    if(updated.rows.length!==1) throw new Error('WALLET_ACCOUNT_STATUS_COMPARE_AND_SET_FAILED')
    await client.query('COMMIT')
    const updatedVersion=Number(updated.rows[0].status_version)
    if(!Number.isSafeInteger(updatedVersion) || updatedVersion!==input.expectedVersion+1) throw new Error('WALLET_ACCOUNT_STATUS_VERSION_INVALID')
    return {outcome:'UPDATED',accountId:input.accountId,status:updated.rows[0].status,version:updatedVersion}
  } catch(error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally { client.release() }
}

export type WalletBalanceProjectionResult =
  | Readonly<{ outcome:'REBUILT'; accountId:string; currency:string; debitTotalMinor:string; creditTotalMinor:string; balanceMinor:string; version:string }>
  | Readonly<{ outcome:'ACCOUNT_NOT_FOUND'; accountId:string }>

/** Rebuilds a balance projection exclusively from posted immutable ledger entries. */
export async function rebuildWalletBalanceProjection(
  pool: W07WebhookPostgresPool, accountId: string,
): Promise<WalletBalanceProjectionResult> {
  if(!validText(accountId,128)) throw new TypeError('WALLET_ACCOUNT_ID_INVALID')
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const account=await client.query<{account_id:string;currency:string;normal_balance:string}>(
      'SELECT account_id,currency,normal_balance FROM wallet_accounts WHERE account_id=$1 FOR UPDATE',
      [accountId],
    )
    const row=account.rows[0]
    if(!row){
      await client.query('ROLLBACK')
      return {outcome:'ACCOUNT_NOT_FOUND',accountId}
    }
    if(!/^[A-Z]{3}$/.test(row.currency) || !['DEBIT','CREDIT'].includes(row.normal_balance)) {
      throw new Error('WALLET_ACCOUNT_IDENTITY_INVALID')
    }
    const totals=await client.query<{debit_total_minor:string;credit_total_minor:string}>(
      "SELECT COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='DEBIT'),0)::text AS debit_total_minor, "+
      "COALESCE(SUM(e.amount_minor) FILTER (WHERE e.direction='CREDIT'),0)::text AS credit_total_minor "+
      "FROM ledger_entries e INNER JOIN ledger_transactions t ON t.transaction_id=e.transaction_id "+
      "WHERE e.account_id=$1 AND e.currency=$2 AND t.status='POSTED'",
      [accountId,row.currency],
    )
    const debit=BigInt(totals.rows[0]?.debit_total_minor ?? '0')
    const credit=BigInt(totals.rows[0]?.credit_total_minor ?? '0')
    const balance=row.normal_balance==='DEBIT' ? debit-credit : credit-debit
    const projection=await client.query<{version:string}>(
      'INSERT INTO wallet_balance_projections (account_id,currency,debit_total_minor,credit_total_minor,balance_minor,version,rebuilt_at) '+
      'VALUES ($1,$2,$3,$4,$5,1,clock_timestamp()) '+
      'ON CONFLICT (account_id) DO UPDATE SET debit_total_minor=EXCLUDED.debit_total_minor,credit_total_minor=EXCLUDED.credit_total_minor,'+
      'balance_minor=EXCLUDED.balance_minor,version=wallet_balance_projections.version+1,'+
      'rebuilt_at=GREATEST(clock_timestamp(),wallet_balance_projections.rebuilt_at+interval \'1 microsecond\') RETURNING version::text AS version',
      [accountId,row.currency,debit.toString(),credit.toString(),balance.toString()],
    )
    await client.query('COMMIT')
    return {outcome:'REBUILT',accountId,currency:row.currency,debitTotalMinor:debit.toString(),creditTotalMinor:credit.toString(),balanceMinor:balance.toString(),version:projection.rows[0]?.version ?? '1'}
  } catch(error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally { client.release() }
}
