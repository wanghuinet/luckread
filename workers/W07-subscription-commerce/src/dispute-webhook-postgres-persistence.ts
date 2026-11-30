import { sha256BytesToHex } from '../../W10-async/src/canonical-json-idempotency.js'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import {
  PaymentPersistenceError,
  type WebhookReceiptResult,
} from './payment-contracts.js'
import {
  parseHyperswitchWebhookEnvelope,
  verifyHyperswitchWebhookSignature,
  type HyperswitchWebhookEnvelope,
} from './hyperswitch-webhook-signature.js'

const PROVIDER = 'hyperswitch'
const DISPUTE_EVENT_TYPES = new Set([
  'dispute_opened',
  'dispute_expired',
  'dispute_accepted',
  'dispute_cancelled',
  'dispute_challenged',
  'dispute_won',
  'dispute_lost',
])
const PAYMENT_ID_PATTERN = /^pay_[A-Za-z0-9]{26}$/
const HASH_PATTERN = /^[0-9a-f]{64}$/
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024

type ReceiptRow = Readonly<{
  event_row_id: string
  event_id: string
  payload_sha256: string
  state: 'RECEIVED' | 'APPLIED' | 'RECONCILIATION_REQUIRED' | 'REJECTED'
  outcome_code: string | null
}>

type ConflictRow = Readonly<{
  conflict_id: string
  existing_payload_sha256: string
  state: 'OPEN' | 'RESOLVED'
  occurrence_count: string | number
  version: string | number
}>

export type HyperswitchDisputePostgresDependencies = Readonly<{
  now?: () => Date
  createEventRowId?: () => string
  createConflictId?: () => string
}>

function nonBlank(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}

function safeInteger(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isSafeInteger(number) ? number : null
}

function isDisputeCandidate(rawBody: ArrayBuffer): boolean {
  if (!(rawBody instanceof ArrayBuffer) || rawBody.byteLength < 2 ||
      rawBody.byteLength > MAX_WEBHOOK_BODY_BYTES) return false
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) &&
      DISPUTE_EVENT_TYPES.has(String((parsed as Record<string, unknown>).event_type))
  } catch {
    return false
  }
}

function dateNow(now?: () => Date): string {
  const value = (now ?? (() => new Date()))()
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
  }
  return value.toISOString()
}

function defaultEventRowId(): string {
  return 'evtrow_' + crypto.randomUUID()
}

function defaultConflictId(): string {
  return 'evtconf_' + crypto.randomUUID()
}

function resultFromReceipt(
  receipt: ReceiptRow,
  payloadHash: string,
  options: Readonly<{ duplicate?: boolean; conflictId?: string }> = {},
): WebhookReceiptResult {
  if (receipt.state === 'RECEIVED' && !options.conflictId) {
    throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
  }
  return {
    outcome: options.conflictId
      ? 'PAYLOAD_CONFLICT'
      : options.duplicate && receipt.state === 'APPLIED' ? 'DUPLICATE'
        : receipt.state === 'APPLIED' ? 'APPLIED'
          : receipt.state === 'REJECTED' ? 'REJECTED' : 'RECONCILIATION_REQUIRED',
    eventId: receipt.event_id,
    receiptId: receipt.event_row_id,
    state: receipt.state,
    payloadSha256: payloadHash,
    ...(options.conflictId ? { conflictId: options.conflictId } : {}),
  }
}

async function readReceipt(
  client: W07WebhookPostgresClient,
  envelope: HyperswitchWebhookEnvelope,
): Promise<ReceiptRow | null> {
  const selected = await client.query<ReceiptRow>(
    'SELECT event_row_id, event_id, payload_sha256, state, outcome_code ' +
    'FROM payment_provider_events WHERE provider = $1 AND merchant_id = $2 AND event_id = $3 LIMIT 1 FOR UPDATE',
    [PROVIDER, envelope.merchantId, envelope.eventId],
  )
  return selected.rows[0] ?? null
}

async function writePayloadConflict(
  client: W07WebhookPostgresClient,
  firstReceipt: ReceiptRow,
  envelope: HyperswitchWebhookEnvelope,
  incomingHash: string,
  now: string,
  createId: () => string,
): Promise<string> {
  if (!HASH_PATTERN.test(firstReceipt.payload_sha256) || firstReceipt.payload_sha256 === incomingHash) {
    throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
  }

  let existing = (await client.query<ConflictRow>(
    'SELECT conflict_id, existing_payload_sha256, state, occurrence_count::text AS occurrence_count, ' +
    'version::text AS version FROM payment_provider_event_conflicts ' +
    'WHERE provider = $1 AND merchant_id = $2 AND event_id = $3 AND incoming_payload_sha256 = $4 LIMIT 1 FOR UPDATE',
    [PROVIDER, envelope.merchantId, envelope.eventId, incomingHash],
  )).rows[0]

  if (!existing) {
    const conflictId = createId()
    if (!/^evtconf_[A-Za-z0-9-]{1,247}$/.test(conflictId)) {
      throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
    }
    const inserted = await client.query<{ conflict_id: string }>(
      'INSERT INTO payment_provider_event_conflicts ' +
      '(conflict_id,provider,merchant_id,event_id,existing_payload_sha256,incoming_payload_sha256,' +
      'state,occurrence_count,version,first_seen_at,last_seen_at,resolved_at,resolution_code) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,'OPEN',1,1,$7::timestamptz,$7::timestamptz,NULL,NULL) " +
      'ON CONFLICT (provider,merchant_id,event_id,incoming_payload_sha256) DO NOTHING RETURNING conflict_id',
      [conflictId, PROVIDER, envelope.merchantId, envelope.eventId,
        firstReceipt.payload_sha256, incomingHash, now],
    )
    if (inserted.rows[0]) return inserted.rows[0].conflict_id
    existing = (await client.query<ConflictRow>(
      'SELECT conflict_id, existing_payload_sha256, state, occurrence_count::text AS occurrence_count, ' +
      'version::text AS version FROM payment_provider_event_conflicts ' +
      'WHERE provider = $1 AND merchant_id = $2 AND event_id = $3 AND incoming_payload_sha256 = $4 LIMIT 1 FOR UPDATE',
      [PROVIDER, envelope.merchantId, envelope.eventId, incomingHash],
    )).rows[0]
  }

  if (!existing || existing.existing_payload_sha256 !== firstReceipt.payload_sha256) {
    throw new PaymentPersistenceError('CONFLICT', 409)
  }
  if (existing.state === 'RESOLVED') return existing.conflict_id

  const count = safeInteger(existing.occurrence_count)
  const version = safeInteger(existing.version)
  if (count === null || version === null) throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
  const updated = await client.query<{ conflict_id: string }>(
    'UPDATE payment_provider_event_conflicts SET occurrence_count = occurrence_count + 1, ' +
    "version = version + 1, last_seen_at = GREATEST(last_seen_at + INTERVAL '1 millisecond', $1::timestamptz) " +
    "WHERE conflict_id = $2 AND state = 'OPEN' AND version = $3 AND occurrence_count = $4 RETURNING conflict_id",
    [now, existing.conflict_id, version, count],
  )
  if (!updated.rows[0]) throw new PaymentPersistenceError('CONFLICT', 409)
  return updated.rows[0].conflict_id
}

async function finalizeReceipt(
  client: W07WebhookPostgresClient,
  envelope: HyperswitchWebhookEnvelope,
  payloadHash: string,
  outcomeCode: string,
  now: string,
): Promise<ReceiptRow> {
  const updated = await client.query<ReceiptRow>(
    "UPDATE payment_provider_events SET state = 'RECONCILIATION_REQUIRED', processed_at = $1::timestamptz, outcome_code = $2 " +
    "WHERE provider = $3 AND merchant_id = $4 AND event_id = $5 AND payload_sha256 = $6 AND state = 'RECEIVED' " +
    'RETURNING event_row_id,event_id,payload_sha256,state,outcome_code',
    [now, outcomeCode, PROVIDER, envelope.merchantId, envelope.eventId, payloadHash],
  )
  if (updated.rows[0]) return updated.rows[0]
  const receipt = await readReceipt(client, envelope)
  if (!receipt || receipt.state === 'RECEIVED') throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
  if (receipt.payload_sha256 !== payloadHash) throw new PaymentPersistenceError('CONFLICT', 409)
  return receipt
}

async function persistDisputeInTransaction(
  client: W07WebhookPostgresClient,
  envelope: HyperswitchWebhookEnvelope,
  payloadHash: string,
  now: string,
  eventRowId: string,
  createConflictId: () => string,
): Promise<WebhookReceiptResult> {
  const resourcePaymentId = envelope.resource.payment_id
  const validPaymentId = typeof resourcePaymentId === 'string' && PAYMENT_ID_PATTERN.test(resourcePaymentId)
    ? resourcePaymentId : null
  const inserted = await client.query<ReceiptRow>(
    'INSERT INTO payment_provider_events ' +
    '(event_row_id,provider,merchant_id,event_id,event_type,payment_id,payload_sha256,state,received_at,processed_at,outcome_code) ' +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,'RECEIVED',$8::timestamptz,NULL,NULL) " +
    'ON CONFLICT (provider,merchant_id,event_id) DO NOTHING ' +
    'RETURNING event_row_id,event_id,payload_sha256,state,outcome_code',
    [eventRowId, PROVIDER, envelope.merchantId, envelope.eventId, envelope.eventType,
      validPaymentId, payloadHash, now],
  )
  const receipt = inserted.rows[0] ?? await readReceipt(client, envelope)
  if (!receipt) throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)

  if (receipt.payload_sha256 !== payloadHash) {
    const conflictId = await writePayloadConflict(
      client, receipt, envelope, payloadHash, now, createConflictId,
    )
    return resultFromReceipt(receipt, payloadHash, { conflictId })
  }
  if (receipt.state !== 'RECEIVED') {
    return resultFromReceipt(receipt, payloadHash, { duplicate: true })
  }

  const outcomeCode = envelope.contentType !== 'dispute_details'
    ? 'DISPUTE_EVENT_CONTENT_TYPE_MISMATCH'
    : resourcePaymentId !== undefined && resourcePaymentId !== null && validPaymentId === null
      ? 'DISPUTE_PAYMENT_REFERENCE_INVALID'
      : envelope.resource.merchant_id !== undefined && envelope.resource.merchant_id !== envelope.merchantId
        ? 'DISPUTE_MERCHANT_REFERENCE_MISMATCH'
        : 'DISPUTE_REQUIRES_LEDGER_RECONCILIATION'
  const stored = await finalizeReceipt(client, envelope, payloadHash, outcomeCode, now)
  return resultFromReceipt(stored, payloadHash)
}

export async function persistHyperswitchDisputeEnvelopePostgres(
  pool: W07WebhookPostgresPool,
  envelope: HyperswitchWebhookEnvelope,
  payloadHash: string,
  dependencies: HyperswitchDisputePostgresDependencies = {},
): Promise<WebhookReceiptResult> {
  if (!HASH_PATTERN.test(payloadHash) || !DISPUTE_EVENT_TYPES.has(envelope.eventType) ||
      !nonBlank(envelope.eventId, 255) || !nonBlank(envelope.merchantId, 256)) {
    throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)
  }
  const now = dateNow(dependencies.now)
  const eventRowId = (dependencies.createEventRowId ?? defaultEventRowId)()
  if (!nonBlank(eventRowId, 255)) throw new PaymentPersistenceError('INTEGRITY_VIOLATION', 500)

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    const result = await persistDisputeInTransaction(
      client, envelope, payloadHash, now, eventRowId,
      dependencies.createConflictId ?? defaultConflictId,
    )
    await client.query('COMMIT')
    transactionOpen = false
    return result
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    }
    if (error instanceof PaymentPersistenceError) throw error
    throw new PaymentPersistenceError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}

/**
 * Signed dispute events are durably recorded as reconciliation work only.
 * This path never changes payment, order, ledger, subscription or entitlement state.
 */
export async function receiveHyperswitchDisputeWebhookPostgres(
  pool: W07WebhookPostgresPool,
  input: Readonly<{
    rawBody: ArrayBuffer
    signatureHeader: string | null | undefined
    webhookSecret: string | null | undefined
    expectedMerchantId: string
  }>,
  dependencies: HyperswitchDisputePostgresDependencies = {},
): Promise<WebhookReceiptResult | null> {
  if (!isDisputeCandidate(input.rawBody)) return null
  if (!(input.rawBody instanceof ArrayBuffer) || input.rawBody.byteLength > MAX_WEBHOOK_BODY_BYTES) {
    throw new PaymentPersistenceError('WEBHOOK_REJECTED', 400)
  }
  if (!await verifyHyperswitchWebhookSignature(input.rawBody, input.signatureHeader, input.webhookSecret)) {
    throw new PaymentPersistenceError('INVALID_SIGNATURE', 401)
  }
  const envelope = parseHyperswitchWebhookEnvelope(input.rawBody, input.expectedMerchantId)
  if (!envelope || !DISPUTE_EVENT_TYPES.has(envelope.eventType)) {
    throw new PaymentPersistenceError('WEBHOOK_REJECTED', 400)
  }
  const payloadHash = await sha256BytesToHex(new Uint8Array(input.rawBody))
  return persistHyperswitchDisputeEnvelopePostgres(pool, envelope, payloadHash, dependencies)
}
