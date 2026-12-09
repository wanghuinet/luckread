import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { changeWalletAccountStatusWithAudit } from './wallet-account-status-runtime.js'

function statusPool() {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values?: unknown[]) {
      calls.push({ sql, values })
      if (sql.startsWith('SELECT status,status_version,last_status_audit_ref')) {
        return { rows: [{ status: 'ACTIVE', status_version: '1', last_status_audit_ref: null }] as unknown as Row[], rowCount: 1 }
      }
      if (sql.startsWith('UPDATE wallet_accounts')) {
        return { rows: [{ status: 'FROZEN', status_version: '2' }] as unknown as Row[], rowCount: 1 }
      }
      return { rows: [] as Row[], rowCount: 1 }
    },
    release: vi.fn(),
  }
  return {
    pool: { connect: async () => client } as unknown as W07WebhookPostgresPool,
    calls,
    client,
  }
}

const actor = { userId: 'creator_001', layer: 'L7' }
const input = {
  accountId: 'acct_creator_001',
  expectedStatus: 'ACTIVE' as const,
  expectedVersion: 1,
  nextStatus: 'FROZEN' as const,
  reasonCode: 'RISK_REVIEW',
}

describe('W07 wallet status audit orchestration', () => {
  it('persists W06 receipt before applying the wallet status CAS', async () => {
    const f = statusPool()
    let auditBody: Record<string, unknown> | undefined
    const fetch = vi.fn(async (request: Request) => {
      auditBody = await request.json() as Record<string, unknown>
      return Response.json({
        eventId: auditBody.eventId,
        action: 'wallet.account_status.changed',
        targetType: 'WalletAccount',
        targetId: input.accountId,
        occurredAt: '2026-12-09T10:00:00.000Z',
        replayed: false,
      }, { status: 201 })
    })
    const result = await changeWalletAccountStatusWithAudit(
      { W06_GOVERNANCE: { fetch } as unknown as Fetcher },
      f.pool,
      actor,
      input,
      'wallet-freeze-001',
    )
    expect(fetch).toHaveBeenCalledOnce()
    expect(auditBody).not.toHaveProperty('occurredAt')
    expect(auditBody).toMatchObject({
      accountId: input.accountId,
      expectedStatus: 'ACTIVE',
      expectedVersion: 1,
      nextStatus: 'FROZEN',
      reasonCode: 'RISK_REVIEW',
    })
    expect(f.calls.some(call => call.sql.startsWith('UPDATE wallet_accounts') && call.values?.[2] === result.auditEventId)).toBe(true)
    expect(result.statusChange).toEqual({
      outcome: 'UPDATED',
      accountId: input.accountId,
      status: 'FROZEN',
      version: 2,
    })
  })

  it('does not mutate W07 when W06 is unavailable or returns an unconfirmed receipt', async () => {
    const unavailable = statusPool()
    await expect(changeWalletAccountStatusWithAudit(
      { W06_GOVERNANCE: { fetch: async () => { throw new Error('offline') } } as unknown as Fetcher },
      unavailable.pool, actor, input, 'wallet-freeze-002',
    )).rejects.toThrow('W06_WALLET_STATUS_AUDIT_UNAVAILABLE')
    expect(unavailable.calls).toHaveLength(0)

    const unconfirmed = statusPool()
    await expect(changeWalletAccountStatusWithAudit(
      { W06_GOVERNANCE: { fetch: async () => Response.json({ eventId: 'wrong' }, { status: 201 }) } as unknown as Fetcher },
      unconfirmed.pool, actor, input, 'wallet-freeze-003',
    )).rejects.toThrow('W06_WALLET_STATUS_AUDIT_UNCONFIRMED')
    expect(unconfirmed.calls).toHaveLength(0)
  })

  it('uses a stable event identity for retry and rejects missing W06 binding', async () => {
    const f = statusPool()
    const eventIds: string[] = []
    const fetch = vi.fn(async (request: Request) => {
      const body = await request.json() as Record<string, unknown>
      eventIds.push(String(body.eventId))
      return Response.json({
        eventId: body.eventId,
        action: 'wallet.account_status.changed',
        targetType: 'WalletAccount',
        targetId: input.accountId,
        occurredAt: '2026-12-09T10:00:00.000Z',
      }, { status: 200 })
    })
    const env = { W06_GOVERNANCE: { fetch } as unknown as Fetcher }
    await changeWalletAccountStatusWithAudit(env, f.pool, actor, input, 'wallet-freeze-retry')
    await changeWalletAccountStatusWithAudit(env, f.pool, actor, input, 'wallet-freeze-retry')
    expect(eventIds[0]).toBe(eventIds[1])
    await expect(changeWalletAccountStatusWithAudit({}, f.pool, actor, input, 'wallet-freeze-004'))
      .rejects.toThrow('W06_WALLET_STATUS_AUDIT_UNAVAILABLE')
  })
})
