import { describe, expect, it, vi } from 'vitest'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  persistVerifiedBuyerJurisdictionEvidencePostgres,
  recordBuyerJurisdictionWebhookPostgres,
  saveBuyerBillingAddressPostgres,
  type BuyerJurisdictionWebhookReceipt,
} from './buyer-jurisdiction-evidence-postgres.js'

const now = '2026-12-02T00:00:00.000Z'
const receipt: BuyerJurisdictionWebhookReceipt = {
  inboxId: 'bwh_123',
  provider: 'SUMSUB',
  providerEventRef: 'evt_123',
  providerEventCreatedAt: now,
  payloadSha256: 'a'.repeat(64),
  signatureVerified: true,
  sandboxMode: false,
}

function poolWithClient(queryImpl: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  const client = {
    query: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values })
      return queryImpl(sql, values)
    }),
    release: vi.fn(),
  } as unknown as W07WebhookPostgresClient
  const pool = {
    query: vi.fn(async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values })
      return queryImpl(sql, values)
    }),
    connect: vi.fn(async () => client),
  } as unknown as W07WebhookPostgresPool
  return { pool, client, calls }
}

describe('buyer jurisdiction PostgreSQL persistence', () => {
  it('stores a verified webhook receipt transactionally', async () => {
    const { pool, calls, client } = poolWithClient(async sql => ({
      rows: sql.startsWith('INSERT INTO buyer_jurisdiction_webhook_inbox')
        ? [{ inbox_id: 'bwh_123', payload_sha256: 'a'.repeat(64) }]
        : [],
      rowCount: sql.startsWith('INSERT INTO buyer_jurisdiction_webhook_inbox') ? 1 : null,
    }))
    await expect(recordBuyerJurisdictionWebhookPostgres(pool, receipt))
      .resolves.toEqual({ outcome: 'RECEIVED', inboxId: 'bwh_123' })
    expect(calls[0]?.sql).toBe('BEGIN')
    expect(calls.at(-1)?.sql).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('stores a new address only as encrypted bytes with a key version', async () => {
    const ciphertext = new Uint8Array(48).fill(7)
    const { pool, calls } = poolWithClient(async sql => ({
      rows: sql.startsWith('SELECT (COALESCE(MAX(address_version)')
        ? [{ next_version: '2' }]
        : [],
      rowCount: null,
    }))
    const result = await saveBuyerBillingAddressPostgres(pool, {
      addressId: 'baddr_123',
      buyerUserId: 'user-123',
      countryCode: 'SG',
      encryptedAddress: ciphertext,
      encryptionKeyVersion: 'kms-key-v3',
      now,
    })
    expect(result).toEqual({ addressId: 'baddr_123', addressVersion: 2 })
    const insert = calls.find(call => call.sql.startsWith('INSERT INTO buyer_billing_addresses'))
    expect(insert?.values).toContain(ciphertext)
    expect(insert?.values).toContain('kms-key-v3')
    expect(insert?.values).not.toContain('123 Example Street')
    expect(calls.some(call => call.sql.includes('pg_advisory_xact_lock'))).toBe(true)
    expect(calls.at(-1)?.sql).toBe('COMMIT')
  })

  it('requires matching non-sandbox, signature-verified inbox receipt before evidence insertion', async () => {
    const { pool, calls } = poolWithClient(async sql => ({
      rows: sql.startsWith('INSERT INTO buyer_jurisdiction_evidence') ? [{ evidence_id: 'bevd_123' }] : [],
      rowCount: sql.startsWith('INSERT INTO buyer_jurisdiction_evidence') ? 1 : null,
    }))
    await persistVerifiedBuyerJurisdictionEvidencePostgres(pool, {
      evidenceId: 'bevd_123',
      buyerUserId: 'user-123',
      addressId: 'baddr_123',
      evidence: {
        provider: 'SUMSUB',
        providerApplicantRef: 'app_123',
        providerCheckRef: 'check_123',
        providerEventRef: 'evt_123',
        providerEventCreatedAt: now,
        evidenceMethod: 'DOCUMENT_POA',
        status: 'VERIFIED_DOCUMENT',
        countryCode: 'SG',
        expiresAt: null,
      },
      payloadSha256: 'a'.repeat(64),
      now,
    })
    const insert = calls.find(call => call.sql.startsWith('INSERT INTO buyer_jurisdiction_evidence'))
    expect(insert?.sql).toContain('JOIN buyer_jurisdiction_webhook_inbox')
    expect(insert?.sql).toContain('i.signature_verified=TRUE')
    expect(insert?.sql).toContain('i.sandbox_mode=FALSE')
    expect(insert?.values).toContain('a'.repeat(64))
  })

  it('does not persist evidence when the buyer does not own the address or inbox is ineligible', async () => {
    const { pool } = poolWithClient(async () => ({ rows: [], rowCount: 0 }))
    await expect(persistVerifiedBuyerJurisdictionEvidencePostgres(pool, {
      evidenceId: 'bevd_123',
      buyerUserId: 'user-123',
      addressId: 'baddr_other',
      evidence: {
        provider: 'SUMSUB',
        providerApplicantRef: 'app_123',
        providerCheckRef: 'check_123',
        providerEventRef: 'evt_123',
        providerEventCreatedAt: now,
        evidenceMethod: 'DOCUMENT_POA',
        status: 'VERIFIED_DOCUMENT',
        countryCode: 'SG',
        expiresAt: null,
      },
      payloadSha256: 'a'.repeat(64),
      now,
    })).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' })
  })
})
