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
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/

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
      'FROM buyer_billing_addresses a JOIN buyer_jurisdiction_webhook_inbox i ' +
      'ON i.provider=$3 AND i.provider_event_ref=$6 AND i.payload_sha256=$13 ' +
      'WHERE a.address_id=$15 AND a.buyer_user_id=$2 AND a.country_code=$10 AND a.declaration_status=\'DECLARED_UNVERIFIED\' ' +
      "AND i.signature_verified=TRUE AND i.sandbox_mode=FALSE AND i.processing_status IN ('RECEIVED','APPLIED') " +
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

export type SaveBuyerBillingAddressInput = Readonly<{
  addressId: string
  buyerUserId: string
  countryCode: string
  encryptedAddress: Uint8Array
  encryptionKeyVersion: string
  now: string
}>

/** Persist only application-encrypted address bytes; plaintext is never accepted by this Store. */
export async function saveBuyerBillingAddressPostgres(
  pool: W07WebhookPostgresPool,
  input: SaveBuyerBillingAddressInput,
): Promise<{ addressId: string; addressVersion: number }> {
  if (
    !/^baddr_[A-Za-z0-9-]{1,120}$/.test(input.addressId) ||
    typeof input.buyerUserId !== 'string' || input.buyerUserId.trim().length < 1 || input.buyerUserId.length > 256 ||
    !/^[A-Z]{2}$/.test(input.countryCode) ||
    !(input.encryptedAddress instanceof Uint8Array) ||
    input.encryptedAddress.byteLength < 29 || input.encryptedAddress.byteLength > 16_384 ||
    typeof input.encryptionKeyVersion !== 'string' || input.encryptionKeyVersion.trim().length < 1 || input.encryptionKeyVersion.length > 128 ||
    !validDate(input.now)
  ) throw new BuyerJurisdictionPersistenceError('VALIDATION_FAILED')

  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [input.buyerUserId])
    const versionResult = await client.query<{ next_version: string }>(
      'SELECT (COALESCE(MAX(address_version),0)+1)::text AS next_version FROM buyer_billing_addresses WHERE buyer_user_id=$1',
      [input.buyerUserId],
    )
    const addressVersion = Number(versionResult.rows[0]?.next_version)
    if (!Number.isSafeInteger(addressVersion) || addressVersion < 1) {
      throw new BuyerJurisdictionPersistenceError('INTEGRITY_VIOLATION')
    }
    await client.query(
      "UPDATE buyer_billing_addresses SET declaration_status='SUPERSEDED',updated_at=$2 " +
      "WHERE buyer_user_id=$1 AND declaration_status='DECLARED_UNVERIFIED'",
      [input.buyerUserId, input.now],
    )
    await client.query(
      'INSERT INTO buyer_billing_addresses ' +
      '(address_id,buyer_user_id,address_version,country_code,encrypted_address,encryption_key_version,declaration_status,created_at,updated_at) ' +
      "VALUES ($1,$2,$3,$4,$5,$6,'DECLARED_UNVERIFIED',$7,$7)",
      [input.addressId, input.buyerUserId, addressVersion, input.countryCode, input.encryptedAddress, input.encryptionKeyVersion, input.now],
    )
    await client.query('COMMIT')
    transactionOpen = false
    return { addressId: input.addressId, addressVersion }
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    }
    if (error instanceof BuyerJurisdictionPersistenceError) throw error
    throw new BuyerJurisdictionPersistenceError('SERVICE_UNAVAILABLE')
  } finally {
    client.release()
  }
}
