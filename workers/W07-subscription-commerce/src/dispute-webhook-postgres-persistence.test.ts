import { describe, expect, it, vi } from 'vitest'
import { sha256BytesToHex } from '../../W10-async/src/canonical-json-idempotency.js'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  persistHyperswitchDisputeEnvelopePostgres,
  receiveHyperswitchDisputeWebhookPostgres,
} from './dispute-webhook-postgres-persistence.js'
import { parseHyperswitchWebhookEnvelope } from './hyperswitch-webhook-signature.js'

const MERCHANT = 'merchant_dispute_test'
const PAYMENT_ID = 'pay_' + 'a'.repeat(26)
const EVENT_ID = 'evt_dispute_' + 'b'.repeat(16)
const SECRET = 'hyperswitch-dispute-test-secret'
const NOW = '2026-11-30T12:00:02.000Z'

function disputeBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    event_id: EVENT_ID,
    event_type: 'dispute_opened',
    merchant_id: MERCHANT,
    timestamp: '2026-11-30T12:00:01.000Z',
    content: {
      type: 'dispute_details',
      object: { dispute_id: 'dp_' + 'c'.repeat(20), payment_id: PAYMENT_ID, merchant_id: MERCHANT, ...overrides },
    },
  })
}

function asBody(value: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(value)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function sign(rawBody: ArrayBuffer, secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'],
  )
  const digest = await crypto.subtle.sign('HMAC', key, rawBody)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

type Receipt = {
  event_row_id: string
  event_id: string
  payload_sha256: string
  state: 'RECEIVED' | 'APPLIED' | 'RECONCILIATION_REQUIRED' | 'REJECTED'
  outcome_code: string | null
}

function fakePool() {
  const calls: Array<{ sql: string; values: unknown[] }> = []
  let storedReceipt: Receipt | null = null
  const client = {
    async query<Row extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      calls.push({ sql, values })
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 }
      if (sql.startsWith('INSERT INTO payment_provider_events')) {
        if (storedReceipt) return { rows: [] as unknown as Row[] }
        storedReceipt = {
          event_row_id: String(values[0]),
          event_id: String(values[3]),
          payload_sha256: String(values[6]),
          state: 'RECEIVED',
          outcome_code: null,
        }
        return { rows: [{ ...storedReceipt }] as unknown as Row[] }
      }
      if (sql.startsWith('SELECT event_row_id, event_id, payload_sha256, state')) {
        return { rows: storedReceipt ? [{ ...storedReceipt }] as unknown as Row[] : [] as unknown as Row[] }
      }
      if (sql.startsWith('UPDATE payment_provider_events SET state')) {
        if (!storedReceipt || storedReceipt.state !== 'RECEIVED') return { rows: [] as unknown as Row[] }
        storedReceipt = {
          ...storedReceipt,
          state: 'RECONCILIATION_REQUIRED',
          outcome_code: String(values[1]),
        }
        return { rows: [{ ...storedReceipt }] as unknown as Row[] }
      }
      throw new Error('Unexpected dispute SQL: ' + sql)
    },
    release: vi.fn(),
  } as unknown as W07WebhookPostgresClient
  const pool = { query: vi.fn(), connect: vi.fn(async () => client) } as unknown as W07WebhookPostgresPool
  return { pool, calls, client, get receipt() { return storedReceipt } }
}

const dependencies = {
  now: () => new Date(NOW),
  createEventRowId: () => 'evtrow_dispute_test',
  createConflictId: () => 'evtconf_dispute_test',
}

describe('W07 signed Hyperswitch dispute webhook persistence', () => {
  it('stores a signed dispute as reconciliation-required without mutating payment or entitlement state', async () => {
    const rawBody = asBody(disputeBody())
    const envelope = parseHyperswitchWebhookEnvelope(rawBody, MERCHANT)
    if (!envelope) throw new Error('invalid dispute test envelope')
    const hash = await sha256BytesToHex(new Uint8Array(rawBody))
    const fake = fakePool()
    const result = await persistHyperswitchDisputeEnvelopePostgres(fake.pool, envelope, hash, dependencies)

    expect(result).toMatchObject({
      outcome: 'RECONCILIATION_REQUIRED',
      state: 'RECONCILIATION_REQUIRED',
      eventId: EVENT_ID,
      receiptId: 'evtrow_dispute_test',
      payloadSha256: hash,
    })
    expect(fake.receipt).toMatchObject({
      event_id: EVENT_ID,
      state: 'RECONCILIATION_REQUIRED',
      outcome_code: 'DISPUTE_REQUIRES_LEDGER_RECONCILIATION',
    })
    expect(fake.calls[0]?.sql).toBe('BEGIN')
    expect(fake.calls.some(call => /UPDATE (payments|orders|refunds|subscriptions|membership_subscriptions)/i.test(call.sql))).toBe(false)
    expect(fake.calls.at(-1)?.sql).toBe('COMMIT')
    expect(fake.client.release).toHaveBeenCalledOnce()
  })

  it('verifies the exact raw-body HMAC before opening a database connection', async () => {
    const rawBody = asBody(disputeBody())
    const fake = fakePool()
    const validSignature = await sign(rawBody)
    await expect(receiveHyperswitchDisputeWebhookPostgres(fake.pool, {
      rawBody, signatureHeader: '0'.repeat(128), webhookSecret: SECRET, expectedMerchantId: MERCHANT,
    }, dependencies)).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' })
    expect(fake.pool.connect).not.toHaveBeenCalled()

    const result = await receiveHyperswitchDisputeWebhookPostgres(fake.pool, {
      rawBody, signatureHeader: validSignature, webhookSecret: SECRET, expectedMerchantId: MERCHANT,
    }, dependencies)
    expect(result?.outcome).toBe('RECONCILIATION_REQUIRED')
  })

  it('keeps dispute events out of the ordinary payment success path and records invalid references for reconciliation', async () => {
    const rawBody = asBody(disputeBody({ payment_id: 'not-a-payment-id' }))
    const envelope = parseHyperswitchWebhookEnvelope(rawBody, MERCHANT)
    if (!envelope) throw new Error('invalid dispute test envelope')
    const fake = fakePool()
    const result = await persistHyperswitchDisputeEnvelopePostgres(
      fake.pool, envelope, await sha256BytesToHex(new Uint8Array(rawBody)), dependencies,
    )
    expect(result.outcome).toBe('RECONCILIATION_REQUIRED')
    expect(fake.receipt?.outcome_code).toBe('DISPUTE_PAYMENT_REFERENCE_INVALID')
    expect(fake.calls.some(call => /UPDATE payments|UPDATE orders|UPDATE refunds/i.test(call.sql))).toBe(false)
  })

  it('returns null for non-dispute events without opening a connection', async () => {
    const fake = fakePool()
    const rawBody = asBody(JSON.stringify({
      event_id: EVENT_ID,
      event_type: 'payment_succeeded',
      merchant_id: MERCHANT,
      content: { type: 'payment_details', object: { payment_id: PAYMENT_ID } },
    }))
    await expect(receiveHyperswitchDisputeWebhookPostgres(fake.pool, {
      rawBody, signatureHeader: 'invalid', webhookSecret: SECRET, expectedMerchantId: MERCHANT,
    }, dependencies)).resolves.toBeNull()
    expect(fake.pool.connect).not.toHaveBeenCalled()
  })
})
