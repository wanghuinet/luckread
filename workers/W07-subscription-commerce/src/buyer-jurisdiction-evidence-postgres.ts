import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { TrustedBuyerAddressEvidence } from './buyer-jurisdiction-evidence.js'

export type BuyerJurisdictionWebhookReceipt = Readonly<{
  inboxId: string
  provider: 'SUMSUB'
  providerEventRef: string
  providerEventCreatedAt: string
  payloadSha256: string
  signatureVerified: true
  sandboxMode: boolean
}>

export type BuyerJurisdictionEvidencePersistenceInput = Readonly<{
  evidenceId: string
  buyerUserId: string
  addressId: string
  evidence: TrustedBuyerAddressEvidence
  payloadSha256: string
  now: string
}>

export type BuyerJurisdictionReceiptOutcome =
  | Readonly<{ outcome: 'RECEIVED'; inboxId: string }>
  | Readonly<{ outcome: 'DUPLICATE'; inboxId: string }>
  | Readonly<{ outcome: 'PAYLOAD_CONFLICT'; inboxId: string }>

export class BuyerJurisdictionPersistenceError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'INTEGRITY_VIOLATION' | 'SERVICE_UNAVAILABLE' | 'RESOURCE_NOT_FOUND') {
    super(code)
    this.name = 'BuyerJurisdictionPersistenceError'
  }
}

const HASH = /^[0-9a-f]{64}$/
const ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,119}$/

function validDate(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function validateReceipt(receipt: BuyerJurisdictionWebhookReceipt): void {
  if (
    !ID.test(receipt.inboxId) ||
    receipt.provider !== 'SUMSUB' ||
    !ID.test(receipt.providerEventRef) ||
    !validDate(receipt.providerEventCreatedAt) ||
    !HASH.test(receipt.payloadSha256) ||
    receipt.signatureVerified !== true ||
    typeof receipt.sandboxMode !== 'boolean'
  ) throw new BuyerJurisdictionPersistenceError('INTEGRITY_VIOLATION')
}

function validateEvidence(input: BuyerJurisdictionEvidencePersistenceInput): void {
  if (
    !/^bevd_[A-Za-z0-9-]{1,120}$/.test(input.evidenceId) ||
    typeof input.buyerUserId !== 'string' || input.buyerUserId.trim().length < 1 || input.buyerUserId.length > 256 ||
    !/^baddr_[A-Za-z0-9-]{1,120}$/.test(input.addressId) ||
    !HASH.test(input.payloadSha256) ||
    !validDate(input.now) ||
    input.evidence.provider !== 'SUMSUB' ||
    !ID.test(input.evidence.providerApplicantRef) ||
    !ID.test(input.evidence.providerCheckRef) ||
    !ID.test(input.evidence.providerEventRef) ||
    !validDate(input.evidence.providerEventCreatedAt) ||
    !/^[A-Z]{2}$/.test(input.evidence.countryCode) ||
    (input.evidence.expiresAt !== null && !validDate(input.evidence.expiresAt)) ||
    !(['DOCUMENT_POA', 'NON_DOCUMENT_RESIDENCY'] as const).includes(input.evidence.evidenceMethod)
  ) throw new BuyerJurisdictionPersistenceError('VALIDATION_FAILED')
}

export async function recordBuyerJurisdictionWebhookPostgres(
  pool: W07WebhookPostgresPool,
  receipt: BuyerJurisdictionWebhookReceipt,
): Promise<BuyerJurisdictionReceiptOutcome> {
  validateReceipt(receipt)
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    const inserted = await client.query<{ inbox_id: string; payload_sha256: string }>(
      'INSERT INTO buyer_jurisdiction_webhook_inbox ' +
      '(inbox_id,provider,provider_event_ref,provider_event_created_at,payload_sha256,signature_verified,sandbox_mode,processing_status,received_at) ' +
      "VALUES ($1,$2,$3,$4,$5,TRUE,$6,'RECEIVED',now()) " +
      'ON CONFLICT (provider,provider_event_ref) DO NOTHING RETURNING inbox_id,payload_sha256',
      [receipt.inboxId, receipt.provider, receipt.providerEventRef, receipt.providerEventCreatedAt, receipt.payloadSha256, receipt.sandboxMode],
    )
    if (inserted.rows[0]) {
      await client.query('COMMIT')
      transactionOpen = false
      return { outcome: 'RECEIVED', inboxId: inserted.rows[0].inbox_id }
    }

    const existing = await client.query<{ inbox_id: string; payload_sha256: string }>(
      'SELECT inbox_id,payload_sha256 FROM buyer_jurisdiction_webhook_inbox ' +
      'WHERE provider=$1 AND provider_event_ref=$2 FOR UPDATE',
      [receipt.provider, receipt.providerEventRef],
    )
    const row = existing.rows[0]
    if (!row) throw new BuyerJurisdictionPersistenceError('SERVICE_UNAVAILABLE')
    if (row.payload_sha256 === receipt.payloadSha256) {
      await client.query('COMMIT')
      transactionOpen = false
      return { outcome: 'DUPLICATE', inboxId: row.inbox_id }
    }

    await client.query(
      'INSERT INTO buyer_jurisdiction_webhook_conflicts ' +
      '(conflict_id,provider,provider_event_ref,first_payload_sha256,incoming_payload_sha256,occurrence_count,first_seen_at,last_seen_at) ' +
      'VALUES ($1,$2,$3,$4,$5,1,now(),now()) ' +
      'ON CONFLICT (provider,provider_event_ref,incoming_payload_sha256) DO UPDATE SET ' +
      'occurrence_count=buyer_jurisdiction_webhook_conflicts.occurrence_count+1,last_seen_at=GREATEST(buyer_jurisdiction_webhook_conflicts.last_seen_at,EXCLUDED.last_seen_at)',
      ['bconf_' + crypto.randomUUID(), receipt.provider, receipt.providerEventRef, row.payload_sha256, receipt.payloadSha256],
    )
    await client.query('COMMIT')
    transactionOpen = false
    return { outcome: 'PAYLOAD_CONFLICT', inboxId: row.inbox_id }
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve the original failure */ }
    }
    if (error instanceof BuyerJurisdictionPersistenceError) throw error
    throw new BuyerJurisdictionPersistenceError('SERVICE_UNAVAILABLE')
  } finally {
    client.release()
  }
}

export async function persistVerifiedBuyerJurisdictionEvidencePostgres(
  pool: W07WebhookPostgresPool,
  input: BuyerJurisdictionEvidencePersistenceInput,
): Promise<void> {
  validateEvidence(input)
  if (
    input.evidence.status !== 'VERIFIED_DOCUMENT' &&
    input.evidence.status !== 'VERIFIED_NON_DOCUMENT'
  ) throw new BuyerJurisdictionPersistenceError('VALIDATION_FAILED')

  try {
    const result = await pool.query(
      'INSERT INTO buyer_jurisdiction_evidence (' +
      'evidence_id,buyer_user_id,address_id,provider,provider_applicant_ref,provider_check_ref,provider_event_ref,' +
      'provider_event_created_at,evidence_method,evidence_status,verified_country_code,verified_at,expires_at,' +
      'provider_payload_sha256,version,created_at,updated_at' +
      ') SELECT $1,$2,a.address_id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1,$14,$14 ' +
      'FROM buyer_billing_addresses a WHERE a.address_id=$15 AND a.buyer_user_id=$2 ' +
      "AND a.declaration_status='DECLARED_UNVERIFIED' " +
      'ON CONFLICT (provider,provider_check_ref,provider_event_ref) DO NOTHING RETURNING evidence_id',
      [
        input.evidenceId, input.buyerUserId, input.evidence.provider,
        input.evidence.providerApplicantRef, input.evidence.providerCheckRef, input.evidence.providerEventRef,
        input.evidence.providerEventCreatedAt, input.evidence.evidenceMethod, input.evidence.status,
        input.evidence.countryCode, input.now, input.evidence.expiresAt, input.payloadSha256,
        input.now, input.addressId,
      ],
    )
    if (result.rowCount !== 1) throw new BuyerJurisdictionPersistenceError('RESOURCE_NOT_FOUND')
  } catch (error) {
    if (error instanceof BuyerJurisdictionPersistenceError) throw error
    throw new BuyerJurisdictionPersistenceError('SERVICE_UNAVAILABLE')
  }
}
