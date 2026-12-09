import { describe, expect, it, vi } from 'vitest'
import { postBalancedLedgerTransaction, validateLedgerPosting, type LedgerPostingInput } from './ledger-posting-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

const input: LedgerPostingInput = {
  transactionId: 'ltx_test_001', transactionType: 'CREATOR_REVENUE',
  sourceType: 'ORDER', sourceId: 'ord_test_001', idempotencyKey: 'order:ord_test_001:revenue:v1',
  requestHash: 'a'.repeat(64), currency: 'USD', occurredAt: '2026-12-09T00:00:00.000Z',
  lines: [
    { accountId: 'acct_platform_payable', direction: 'DEBIT', amountMinor: 850 },
    { accountId: 'acct_creator_payable', direction: 'CREDIT', amountMinor: 850 },
  ],
}

function poolFixture(options: { inserted?: boolean; existing?: Record<string,string>; failAt?: string } = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql: string, values?: unknown[]) {
      calls.push({sql,values})
      if (options.failAt && sql.includes(options.failAt)) throw new Error('simulated database failure')
      if (sql.startsWith('INSERT INTO ledger_transactions')) {
        return { rows: options.inserted === false ? [] : [{ transaction_id: input.transactionId }] as unknown as Row[], rowCount: 1 }
      }
      if (sql.startsWith('SELECT transaction_id,request_hash,status')) {
        return { rows: options.existing ? [options.existing] as unknown as Row[] : [], rowCount: options.existing ? 1 : 0 }
      }
      if (sql.startsWith('SELECT account_id,currency,status,normal_balance')) {
        return { rows: [
          {account_id:'acct_platform_payable',currency:'USD',status:'ACTIVE',normal_balance:'DEBIT'},
          {account_id:'acct_creator_payable',currency:'USD',status:'ACTIVE',normal_balance:'CREDIT'},
        ] as unknown as Row[], rowCount: 2 }
      }
      return { rows: [] as Row[], rowCount: 1 }
    },
    release: vi.fn(),
  }
  const pool = { connect: async () => client } as unknown as W07WebhookPostgresPool
  return { pool, calls, client }
}

describe('W07 immutable ledger posting', () => {
  it('accepts integer minor-unit double-entry postings only when debit equals credit', () => {
    expect(validateLedgerPosting(input)).toBe(true)
    expect(validateLedgerPosting({...input, lines:[input.lines[0], {...input.lines[1], amountMinor:849}]})).toBe(false)
    expect(validateLedgerPosting({...input, lines:[input.lines[0], {...input.lines[1], amountMinor:850.5}]})).toBe(false)
    expect(validateLedgerPosting({...input, currency:'usd'})).toBe(false)
  })

  it('writes entries and balance projections in one transaction before posting', async () => {
    const f=poolFixture()
    await expect(postBalancedLedgerTransaction(f.pool,input)).resolves.toEqual({outcome:'POSTED',transactionId:input.transactionId})
    const sql=f.calls.map(x=>x.sql)
    expect(sql[0]).toBe('BEGIN')
    expect(sql.filter(x=>x.startsWith('INSERT INTO ledger_entries'))).toHaveLength(2)
    expect(sql.filter(x=>x.startsWith('INSERT INTO wallet_balance_projections'))).toHaveLength(2)
    expect(sql.some(x=>x.includes("status='POSTED'"))).toBe(true)
    expect(sql.at(-1)).toBe('COMMIT')
    expect(f.client.release).toHaveBeenCalledOnce()
  })

  it('returns ALREADY_POSTED for an identical idempotent replay', async () => {
    const f=poolFixture({inserted:false,existing:{transaction_id:input.transactionId,request_hash:input.requestHash,status:'POSTED'}})
    await expect(postBalancedLedgerTransaction(f.pool,input)).resolves.toEqual({outcome:'ALREADY_POSTED',transactionId:input.transactionId})
    expect(f.calls.some(x=>x.sql.startsWith('INSERT INTO ledger_entries'))).toBe(false)
  })

  it('rejects idempotency-key reuse with a different request hash', async () => {
    const f=poolFixture({inserted:false,existing:{transaction_id:input.transactionId,request_hash:'b'.repeat(64),status:'POSTED'}})
    await expect(postBalancedLedgerTransaction(f.pool,input)).resolves.toEqual({outcome:'IDEMPOTENCY_CONFLICT',transactionId:input.transactionId})
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })

  it('rolls back all facts if an account is unavailable or projection write fails', async () => {
    const f=poolFixture({failAt:'INSERT INTO wallet_balance_projections'})
    await expect(postBalancedLedgerTransaction(f.pool,input)).rejects.toThrow('simulated database failure')
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.client.release).toHaveBeenCalledOnce()
  })
})
