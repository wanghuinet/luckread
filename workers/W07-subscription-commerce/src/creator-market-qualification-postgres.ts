import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { SubscriptionRuntimeError } from './subscription-runtime.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'

type Row = Record<string, unknown>
type ReviewSubmitter = (input: Readonly<{
  reviewRequestId: string
  merchantId: string
  creatorId: string
  marketCode: string
  associationVersion: number
  declarationVersion: number
  policyVersion: string
  evidenceRefs: string[]
}>) => Promise<unknown>

function fail(code: 'VALIDATION_FAILED' | 'RESOURCE_NOT_FOUND' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', status: number): never {
  throw new SubscriptionRuntimeError(code, status)
}

const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= max &&
  value === value.trim() &&
  !/[\u0000-\u001f\u007f]/.test(value)

async function makeRequestId(command: {
  creatorId: string
  merchantId: string
  marketCode: string
  declarationVersion: number
  key: string
}): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode([
        command.creatorId,
        command.merchantId,
        command.marketCode,
        String(command.declarationVersion),
        command.key,
      ].join('\u0000')),
    ),
  )
  return 'mmrq_' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32)
}

/** Verify the latest declaration and approved jurisdiction policy before handing references to W06. */
export async function submitCreatorMarketQualificationPostgres(
  pool: W07WebhookPostgresPool,
  command: {
    creatorId: string
    merchantId: string
    marketCode: string
    applicantUserId: string
    idempotencyKey: string
    input: unknown
  },
  submit: ReviewSubmitter,
): Promise<unknown> {
  if (
    !clean(command.creatorId, 128) ||
    !/^mrc_[A-Za-z0-9]{26}$/.test(command.merchantId) ||
    !isCatalogMarketCode(command.marketCode) ||
    !clean(command.applicantUserId, 256) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey)
  ) {
    fail('VALIDATION_FAILED', 400)
  }
  if (!command.input || typeof command.input !== 'object' || Array.isArray(command.input)) {
    fail('VALIDATION_FAILED', 400)
  }

  const body = command.input as Record<string, unknown>
  if (
    Object.keys(body).sort().join(',') !== 'declarationVersion,evidenceRefs' ||
    !Number.isSafeInteger(body.declarationVersion) ||
    Number(body.declarationVersion) < 1 ||
    !Array.isArray(body.evidenceRefs) ||
    body.evidenceRefs.length < 1 ||
    body.evidenceRefs.length > 50 ||
    body.evidenceRefs.some((value) => !clean(value, 512) || !/^evidence:[A-Za-z0-9:_-]+$/.test(value))
  ) {
    fail('VALIDATION_FAILED', 400)
  }

  let result: { rows: Row[] }
  try {
    result = await pool.query<Row>(
      `WITH current_association AS (
        SELECT DISTINCT ON (creator_id, merchant_id) creator_id, merchant_id, status, version
          FROM creator_merchant_associations
         WHERE creator_id = $1 AND merchant_id = $2
         ORDER BY creator_id, merchant_id, version DESC
      ), current_admission AS (
        SELECT DISTINCT ON (creator_id, market_code) *
          FROM merchant_market_admissions
         WHERE creator_id = $1 AND merchant_id = $2 AND market_code = $3
         ORDER BY creator_id, market_code, declaration_version DESC, version DESC
      )
      SELECT a.admission_id, a.creator_id, a.merchant_id, a.market_code, a.state,
             a.version::text AS admission_version,
             a.association_version::text AS association_version,
             a.declaration_version::text AS declaration_version,
             c.version::text AS current_association_version,
             c.status AS association_status,
             m.status AS merchant_status,
             p.policy_id
        FROM current_admission a
        JOIN current_association c ON c.creator_id = a.creator_id AND c.merchant_id = a.merchant_id
        JOIN merchant_profiles m ON m.merchant_id = a.merchant_id
        JOIN jurisdiction_policy_versions p ON p.market_code = a.market_code
         AND p.product_type = 'SUBSCRIPTION' AND p.transaction_type = 'INITIAL' AND p.status = 'APPROVED'
         AND p.product_seller_role = 'CREATOR'
         AND p.tax_collection_role IN ('CREATOR_COLLECTS', 'PLATFORM_DEEMED_SUPPLIER', 'MARKETPLACE_FACILITATOR')
         AND p.tax_calculation_provider_ref IS NOT NULL AND p.psp_route_policy_ref IS NOT NULL
         AND p.effective_from <= now() AND (p.effective_until IS NULL OR p.effective_until > now())
       WHERE a.state IN ('SELECTED', 'REVIEW_REQUIRED') AND a.declaration_version = $4
         AND a.association_version = c.version
         AND c.status IN ('PENDING_REVIEW', 'ACTIVE') AND m.status IN ('PENDING', 'ACTIVE')
       ORDER BY p.policy_version DESC LIMIT 1`,
      [command.creatorId, command.merchantId, command.marketCode, body.declarationVersion],
    )
  } catch {
    fail('SERVICE_UNAVAILABLE', 503)
  }

  const row = result.rows[0]
  if (!row) fail('CONFLICT', 409)
  if (!['SELECTED', 'REVIEW_REQUIRED'].includes(String(row.state))) fail('CONFLICT', 409)

  const associationVersion = Number(row.association_version)
  const declarationVersion = Number(row.declaration_version)
  if (
    !Number.isSafeInteger(associationVersion) ||
    associationVersion < 1 ||
    declarationVersion !== Number(body.declarationVersion) ||
    typeof row.policy_id !== 'string' ||
    !row.policy_id
  ) {
    fail('CONFLICT', 409)
  }
  const admissionVersion = Number(row.admission_version)
  if (!Number.isSafeInteger(admissionVersion) || admissionVersion < 1) fail('SERVICE_UNAVAILABLE', 503)

  const reviewRequestId = await makeRequestId({
    creatorId: command.creatorId,
    merchantId: command.merchantId,
    marketCode: command.marketCode,
    declarationVersion,
    key: command.idempotencyKey,
  })
  const submitted = await submit({
    reviewRequestId,
    merchantId: command.merchantId,
    creatorId: command.creatorId,
    marketCode: command.marketCode,
    associationVersion,
    declarationVersion,
    policyVersion: row.policy_id,
    evidenceRefs: body.evidenceRefs as string[],
  })

  try {
    const changed = await pool.query<Row>(
      `UPDATE merchant_market_admissions
          SET state = 'REVIEW_REQUIRED', version = version + 1,
              updated_at = GREATEST(clock_timestamp(), updated_at + INTERVAL '1 microsecond')
        WHERE admission_id = $1 AND state = 'SELECTED' AND version = $2
        RETURNING state, version::text AS version`,
      [row.admission_id, admissionVersion],
    )
    if ((changed.rowCount ?? changed.rows.length) === 0) {
      const current = await pool.query<Row>(
        'SELECT state FROM merchant_market_admissions WHERE admission_id = $1',
        [row.admission_id],
      )
      if (!['REVIEW_REQUIRED', 'ACTIVE'].includes(String(current.rows[0]?.state))) fail('CONFLICT', 409)
    }
  } catch (error) {
    if (error instanceof SubscriptionRuntimeError) throw error
    fail('SERVICE_UNAVAILABLE', 503)
  }

  return submitted
}
