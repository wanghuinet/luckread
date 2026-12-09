import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type LedgerDirection = 'DEBIT' | 'CREDIT'
export type LedgerPostingLine = Readonly<{ accountId: string; direction: LedgerDirection; amountMinor: number }>
export type LedgerPostingInput = Readonly<{
  transactionId: string; transactionType: string; sourceType: string; sourceId: string
  idempotencyKey: string; requestHash: string; currency: string; occurredAt: string
  lines: readonly LedgerPostingLine[]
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
      'INSERT INTO ledger_transactions (transaction_id,transaction_type,source_type,source_id,idempotency_key,request_hash,currency,status,occurred_at,created_at) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,'POSTING',$8,now()) ON CONFLICT (idempotency_key) DO NOTHING RETURNING transaction_id",
      [input.transactionId,input.transactionType,input.sourceType,input.sourceId,input.idempotencyKey,input.requestHash,input.currency,input.occurredAt],
    )
    if (inserted.rows.length === 0) {
      const existing = await client.query<{ transaction_id: string; request_hash: string; status: string }>(
        'SELECT transaction_id,request_hash,status FROM ledger_transactions WHERE idempotency_key=$1 FOR UPDATE',
        [input.idempotencyKey],
      )
      const row = existing.rows[0]
      if (!row || row.request_hash !== input.requestHash || row.transaction_id !== input.transactionId) {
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
      return !account || account.currency !== input.currency || account.status !== 'ACTIVE' ||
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
