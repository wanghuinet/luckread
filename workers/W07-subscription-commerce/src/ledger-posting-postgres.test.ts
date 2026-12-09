import { describe, expect, it, vi } from 'vitest'
import { changeWalletAccountStatus, createWalletAccount, postBalancedLedgerTransaction, rebuildWalletBalanceProjection, validateLedgerPosting, type LedgerPostingInput } from './ledger-posting-postgres.js'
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
      if (sql.startsWith('UPDATE wallet_balance_projections')) {
        return { rows: [{account_id: String(values?.[0])}] as unknown as Row[], rowCount: 1 }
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
    expect(sql.filter(x=>x.startsWith('UPDATE wallet_balance_projections'))).toHaveLength(2)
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
    const f=poolFixture({failAt:'UPDATE wallet_balance_projections'})
    await expect(postBalancedLedgerTransaction(f.pool,input)).rejects.toThrow('simulated database failure')
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
    expect(f.client.release).toHaveBeenCalledOnce()
  })
})


describe('W07 wallet account and balance projection lifecycle', () => {
  it('creates a wallet account and its zero projection atomically', async () => {
    const calls: string[]=[]
    const client={
      async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string) {
        calls.push(sql)
        if(sql.startsWith('INSERT INTO wallet_accounts')) return {rows:[{account_id:'acct_creator_001'}] as unknown as Row[],rowCount:1}
        return {rows:[] as Row[],rowCount:1}
      },
      release:vi.fn(),
    }
    const pool={connect:async()=>client} as unknown as W07WebhookPostgresPool
    await expect(createWalletAccount(pool,{
      accountId:'acct_creator_001',ownerType:'CREATOR',ownerId:'creator_001',
      accountCode:'CREATOR_PAYABLE',currency:'USD',normalBalance:'CREDIT',
    })).resolves.toEqual({outcome:'CREATED',accountId:'acct_creator_001'})
    expect(calls[0]).toBe('BEGIN')
    expect(calls.some(sql=>sql.startsWith('INSERT INTO wallet_balance_projections'))).toBe(true)
    expect(calls.at(-1)).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('does not silently bind a natural account identity to a different account id', async () => {
    const calls:string[]=[]
    const client={
      async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string) {
        calls.push(sql)
        if(sql.startsWith('INSERT INTO wallet_accounts')) return {rows:[] as Row[],rowCount:0}
        if(sql.startsWith('SELECT account_id,normal_balance FROM wallet_accounts')) return {rows:[{account_id:'acct_existing',normal_balance:'CREDIT'}] as unknown as Row[],rowCount:1}
        return {rows:[] as Row[],rowCount:0}
      },
      release:vi.fn(),
    }
    const pool={connect:async()=>client} as unknown as W07WebhookPostgresPool
    await expect(createWalletAccount(pool,{
      accountId:'acct_replacement',ownerType:'CREATOR',ownerId:'creator_001',
      accountCode:'CREATOR_PAYABLE',currency:'USD',normalBalance:'CREDIT',
    })).resolves.toEqual({outcome:'IDENTITY_CONFLICT',accountId:'acct_existing'})
    expect(calls.at(-1)).toBe('ROLLBACK')
  })

  it('rebuilds large balance totals with exact bigint arithmetic from posted ledger entries', async () => {
    const calls:string[]=[]
    const client={
      async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string) {
        calls.push(sql)
        if(sql.startsWith('SELECT account_id,currency,normal_balance')) {
          return {rows:[{account_id:'acct_creator_001',currency:'USD',normal_balance:'CREDIT'}] as unknown as Row[],rowCount:1}
        }
        if(sql.startsWith('SELECT COALESCE(SUM')) {
          return {rows:[{debit_total_minor:'1',credit_total_minor:'9223372036854775806'}] as unknown as Row[],rowCount:1}
        }
        if(sql.startsWith('INSERT INTO wallet_balance_projections')) {
          return {rows:[{version:'4'}] as unknown as Row[],rowCount:1}
        }
        return {rows:[] as Row[],rowCount:1}
      },
      release:vi.fn(),
    }
    const pool={connect:async()=>client} as unknown as W07WebhookPostgresPool
    await expect(rebuildWalletBalanceProjection(pool,'acct_creator_001')).resolves.toEqual({
      outcome:'REBUILT',accountId:'acct_creator_001',currency:'USD',
      debitTotalMinor:'1',creditTotalMinor:'9223372036854775806',
      balanceMinor:'9223372036854775805',version:'4',
    })
    expect(calls.some(sql=>sql.includes("t.status='POSTED'"))).toBe(true)
    expect(calls.at(-1)).toBe('COMMIT')
  })
})


describe('W07 audited wallet account status lifecycle', () => {
  const request = {
    accountId:'acct_creator_001',expectedStatus:'ACTIVE' as const,expectedVersion:1,
    nextStatus:'FROZEN' as const,reasonCode:'RISK_REVIEW',auditReference:'evt_wallet_frozen_001',
  }

  function statusPool(options:{row?:{status:'ACTIVE'|'FROZEN'|'SUSPENDED'|'CLOSED';status_version:string | number;last_status_audit_ref:string|null};failUpdate?:boolean}={}){
    const calls:Array<{sql:string;values?:unknown[]}>=[]
    const client={
      async query<Row extends Record<string,unknown> = Record<string,unknown>>(sql:string,values?:unknown[]){
        calls.push({sql,values})
        if(sql.startsWith('SELECT status,status_version,last_status_audit_ref')){
          return {rows:options.row?[options.row] as unknown as Row[]:[],rowCount:options.row?1:0}
        }
        if(sql.startsWith('UPDATE wallet_accounts')){
          if(options.failUpdate) return {rows:[] as Row[],rowCount:0}
          return {rows:[{status:'FROZEN',status_version:2}] as unknown as Row[],rowCount:1}
        }
        return {rows:[] as Row[],rowCount:1}
      },
      release:vi.fn(),
    }
    return {pool:{connect:async()=>client} as unknown as W07WebhookPostgresPool,calls,client}
  }

  it('applies a versioned status change only after receiving an audit reference',async()=>{
    const f=statusPool({row:{status:'ACTIVE',status_version:1,last_status_audit_ref:null}})
    await expect(changeWalletAccountStatus(f.pool,request)).resolves.toEqual({
      outcome:'UPDATED',accountId:request.accountId,status:'FROZEN',version:2,
    })
    expect(f.calls.some(x=>x.sql.startsWith('UPDATE wallet_accounts') && x.values?.[2]===request.auditReference)).toBe(true)
    expect(f.calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('normalizes PostgreSQL BIGINT status versions returned as strings',async()=>{
    const f=statusPool({row:{status:'ACTIVE',status_version:'1',last_status_audit_ref:null}})
    await expect(changeWalletAccountStatus(f.pool,request)).resolves.toMatchObject({
      outcome:'UPDATED',status:'FROZEN',version:2,
    })
  })

  it('returns ALREADY_APPLIED for an exact retry with the same audit receipt',async()=>{
    const f=statusPool({row:{status:'FROZEN',status_version:2,last_status_audit_ref:request.auditReference}})
    await expect(changeWalletAccountStatus(f.pool,request)).resolves.toEqual({
      outcome:'ALREADY_APPLIED',accountId:request.accountId,status:'FROZEN',version:2,
    })
    expect(f.calls.some(x=>x.sql.startsWith('UPDATE wallet_accounts'))).toBe(false)
  })

  it('fails closed on stale versions and terminal CLOSED accounts',async()=>{
    const stale=statusPool({row:{status:'SUSPENDED',status_version:3,last_status_audit_ref:'evt_other'}})
    await expect(changeWalletAccountStatus(stale.pool,request)).resolves.toMatchObject({outcome:'STATE_CONFLICT',currentVersion:3})
    const closed=statusPool({row:{status:'CLOSED',status_version:4,last_status_audit_ref:'evt_closed'}})
    await expect(changeWalletAccountStatus(closed.pool,{...request,expectedStatus:'CLOSED',expectedVersion:4,nextStatus:'ACTIVE'})).rejects.toThrow('WALLET_ACCOUNT_STATUS_TRANSITION_INVALID')
  })

  it('rejects transitions without reason/audit evidence and rolls back CAS failures',async()=>{
    const f=statusPool({row:{status:'ACTIVE',status_version:1,last_status_audit_ref:null},failUpdate:true})
    await expect(changeWalletAccountStatus(f.pool,{...request,auditReference:''})).rejects.toThrow('WALLET_ACCOUNT_STATUS_INPUT_INVALID')
    await expect(changeWalletAccountStatus(f.pool,request)).rejects.toThrow('WALLET_ACCOUNT_STATUS_COMPARE_AND_SET_FAILED')
    expect(f.calls.at(-1)?.sql).toBe('ROLLBACK')
  })
})
