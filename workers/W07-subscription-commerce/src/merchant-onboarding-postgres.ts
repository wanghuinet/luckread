import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type MerchantOnboardingInput = Readonly<{
  creatorId: string
  requestedByUserId: string
  idempotencyKey: string
  input: unknown
  now: string
}>
export type MerchantOnboardingResult = Readonly<{
  merchantId: string
  associationId: string
  merchantStatus: 'PENDING'
  associationStatus: 'PENDING_REVIEW'
  version: 1
  replayed: boolean
}>
export class MerchantOnboardingError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}
type Row = Record<string, unknown>
type Client = Awaited<ReturnType<W07WebhookPostgresPool['connect']>>

const MERCHANT_TYPES = new Set(['INDIVIDUAL','BUSINESS','BRAND','ORGANIZATION','SERVICE_PROVIDER'])
const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value === value.trim() && value.length >= 1 &&
  value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)

async function stableId(prefix: string, creatorId: string, idempotencyKey: string): Promise<string> {
  const bytes = new TextEncoder().encode(creatorId + '\u0000' + idempotencyKey)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let bits = 0
  let value = 0
  let encoded = ''
  for (const byte of digest) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 6 && encoded.length < 26) {
      bits -= 6
      encoded += alphabet[(value >>> bits) & 63]
    }
    if (encoded.length === 26) break
  }
  if (encoded.length !== 26) throw new MerchantOnboardingError('SERVICE_UNAVAILABLE', 503)
  return prefix + encoded
}

function parseInput(value: unknown): { merchantType: string; displayName: string; identityRef: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MerchantOnboardingError('VALIDATION_FAILED', 400)
  }
  const body = value as Record<string, unknown>
  const keys = Object.keys(body).sort()
  if (keys.length !== 3 || keys[0] !== 'displayName' || keys[1] !== 'identityRef' || keys[2] !== 'merchantType' ||
      !MERCHANT_TYPES.has(String(body.merchantType)) ||
      !clean(body.displayName, 160) || !clean(body.identityRef, 512)) {
    throw new MerchantOnboardingError('VALIDATION_FAILED', 400)
  }
  return { merchantType: body.merchantType as string, displayName: body.displayName as string, identityRef: body.identityRef as string }
}

/**
 * Creates the W07 merchant shell and the W08-verified creator association in
 * one finance transaction. Both remain pending; this endpoint is not KYC,
 * merchant approval, market qualification, or payment activation.
 */
export async function createMerchantOnboardingPostgres(
  pool: W07WebhookPostgresPool,
  command: MerchantOnboardingInput,
): Promise<MerchantOnboardingResult> {
  if (!clean(command.creatorId, 128) || !clean(command.requestedByUserId, 128) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey) ||
      !Number.isFinite(Date.parse(command.now))) {
    throw new MerchantOnboardingError('VALIDATION_FAILED', 400)
  }
  const input = parseInput(command.input)
  const merchantId = await stableId('mrc_', command.creatorId, command.idempotencyKey)
  const associationId = await stableId('cma_', command.creatorId, command.idempotencyKey)
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [command.creatorId])
    const existing = await client.query<Row>(
      `SELECT a.association_id, a.creator_id, a.requested_by_user_id, a.status AS association_status,
              a.version AS association_version, m.merchant_id, m.merchant_type, m.display_name,
              m.identity_ref, m.status AS merchant_status
         FROM creator_merchant_associations a
         JOIN merchant_profiles m ON m.merchant_id=a.merchant_id
        WHERE a.association_id=$1`,
      [associationId],
    )
    if (existing.rows.length) {
      const row = existing.rows[0]!
      if (row.creator_id !== command.creatorId || row.requested_by_user_id !== command.requestedByUserId ||
          row.merchant_type !== input.merchantType || row.display_name !== input.displayName ||
          row.identity_ref !== input.identityRef || row.merchant_status !== 'PENDING' ||
          row.association_status !== 'PENDING_REVIEW' || Number(row.association_version) !== 1) {
        throw new MerchantOnboardingError('CONFLICT', 409)
      }
      await client.query('COMMIT')
      transactionOpen = false
      return { merchantId, associationId, merchantStatus: 'PENDING', associationStatus: 'PENDING_REVIEW', version: 1, replayed: true }
    }
    const now = new Date(command.now).toISOString()
    await client.query(
      `INSERT INTO merchant_profiles
         (merchant_id, merchant_type, status, display_name, identity_ref, version, created_at, updated_at)
       VALUES ($1,$2,'PENDING',$3,$4,1,$5,$5)`,
      [merchantId, input.merchantType, input.displayName, input.identityRef, now],
    )
    await client.query(
      `INSERT INTO creator_merchant_associations
         (association_id, creator_id, merchant_id, creator_identity_authority, creator_identity_ref,
          requested_by_user_id, status, version, created_at, updated_at)
       VALUES ($1,$2,$3,'W08',$2,$4,'PENDING_REVIEW',1,$5,$5)`,
      [associationId, command.creatorId, merchantId, command.requestedByUserId, now],
    )
    await client.query('COMMIT')
    transactionOpen = false
    return { merchantId, associationId, merchantStatus: 'PENDING', associationStatus: 'PENDING_REVIEW', version: 1, replayed: false }
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve the original failure */ }
    }
    if (error instanceof MerchantOnboardingError) throw error
    const code = (error as { code?: unknown } | null)?.code
    if (code === '23505' || code === '23514') throw new MerchantOnboardingError('CONFLICT', 409)
    throw new MerchantOnboardingError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
