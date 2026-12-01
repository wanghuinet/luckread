import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type CreatorMarketDeclarationCommand = Readonly<{
  creatorId: string
  merchantId: string
  requestedByUserId: string
  idempotencyKey: string
  input: unknown
  now: string
}>
export type CreatorMarketDeclarationResult = Readonly<{
  merchantId: string
  creatorId: string
  associationVersion: number
  replayed: boolean
  markets: ReadonlyArray<{
    marketCode: string
    admissionId: string
    declarationVersion: number
    state: 'SELECTED'
  }>
}>
export class CreatorMarketDeclarationError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'RESOURCE_NOT_FOUND' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}
type Row = Record<string, unknown>

const LEGAL_FORMS = new Set(['INDIVIDUAL','SOLE_PROPRIETOR','CORPORATION','LLC','PARTNERSHIP','NONPROFIT','OTHER'])
const MARKET_PATTERN = /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/
const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value === value.trim() && value.length > 0 &&
  value.length <= max && !/[\u0000-\u001f\u007f]/.test(value)

function knownCountryCode(code: string): boolean {
  try {
    const display = new Intl.DisplayNames(['en'], { type: 'region' }).of(code)
    return typeof display === 'string' && display.length > 0 && display !== code && display !== 'Unknown Region'
  } catch {
    return false
  }
}

function parseInput(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  const body = value as Record<string, unknown>
  const keys = Object.keys(body).sort()
  if (keys.join(',') !== 'markets,sellerEstablishmentCountry,sellerLegalForm,sellerTaxResidenceCountry' ||
      !clean(body.sellerEstablishmentCountry, 2) || !/^[A-Z]{2}$/.test(body.sellerEstablishmentCountry) ||
      !knownCountryCode(body.sellerEstablishmentCountry) ||
      !clean(body.sellerTaxResidenceCountry, 2) || !/^[A-Z]{2}$/.test(body.sellerTaxResidenceCountry) ||
      !knownCountryCode(body.sellerTaxResidenceCountry) ||
      typeof body.sellerLegalForm !== 'string' || !LEGAL_FORMS.has(body.sellerLegalForm) ||
      !Array.isArray(body.markets) || body.markets.length < 1 || body.markets.length > 50) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  const markets = body.markets as unknown[]
  if (!markets.every((item) => typeof item === 'string' && MARKET_PATTERN.test(item) &&
      knownCountryCode(item.split('-')[0]!))) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  const normalized = [...markets as string[]].sort()
  if (new Set(normalized).size !== normalized.length) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  return {
    sellerEstablishmentCountry: body.sellerEstablishmentCountry,
    sellerLegalForm: body.sellerLegalForm,
    sellerTaxResidenceCountry: body.sellerTaxResidenceCountry,
    markets: normalized,
  } as const
}

async function deterministicAdmissionId(
  creatorId: string, merchantId: string, idempotencyKey: string, marketCode: string,
): Promise<string> {
  const bytes = new TextEncoder().encode([creatorId, merchantId, idempotencyKey, marketCode].join('\u0000'))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return 'mma_' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 26)
}

/**
 * Records a creator's immutable, multi-market declaration in one W07 transaction.
 * Selection is not qualification: every row remains SELECTED and cannot activate checkout.
 */
export async function declareCreatorMarketsPostgres(
  pool: W07WebhookPostgresPool,
  command: CreatorMarketDeclarationCommand,
): Promise<CreatorMarketDeclarationResult> {
  if (!clean(command.creatorId, 128) || !clean(command.merchantId, 128) ||
      !clean(command.requestedByUserId, 128) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey) ||
      !Number.isFinite(Date.parse(command.now))) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  const input = parseInput(command.input)
  const ids = await Promise.all(input.markets.map((market) =>
    deterministicAdmissionId(command.creatorId, command.merchantId, command.idempotencyKey, market)))
  const client = await pool.connect()
  let transactionOpen = false
  try {
    await client.query('BEGIN')
    transactionOpen = true
    // Serialize all declarations for this creator so per-market declaration versions
    // remain monotonic even when different merchants/market sets are submitted concurrently.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [command.creatorId])
    const association = await client.query<Row>(
      `SELECT a.version::text AS association_version, a.status AS association_status,
              m.status AS merchant_status
         FROM creator_merchant_associations a
         JOIN merchant_profiles m ON m.merchant_id=a.merchant_id
        WHERE a.creator_id=$1 AND a.merchant_id=$2
        ORDER BY a.version DESC
        LIMIT 1`,
      [command.creatorId, command.merchantId],
    )
    const link = association.rows[0]
    if (!link) throw new CreatorMarketDeclarationError('RESOURCE_NOT_FOUND', 404)
    const associationVersion = Number(link.association_version)
    if (!Number.isSafeInteger(associationVersion) || associationVersion < 1 ||
        !['PENDING_REVIEW','ACTIVE'].includes(String(link.association_status)) ||
        !['PENDING','ACTIVE'].includes(String(link.merchant_status))) {
      throw new CreatorMarketDeclarationError('CONFLICT', 409)
    }

    const existing = await client.query<Row>(
      `SELECT admission_id, creator_id, merchant_id, market_code, state,
              association_version::text AS association_version,
              declaration_version::text AS declaration_version,
              seller_establishment_country, seller_legal_form, seller_tax_residence_country,
              declared_by_user_id
         FROM merchant_market_admissions
        WHERE admission_id = ANY($1::text[])
        ORDER BY market_code`,
      [ids],
    )
    if (existing.rows.length > 0) {
      if (existing.rows.length !== input.markets.length) {
        throw new CreatorMarketDeclarationError('CONFLICT', 409)
      }
      const byMarket = new Map(existing.rows.map((row) => [String(row.market_code), row]))
      const resultMarkets = input.markets.map((market) => {
        const row = byMarket.get(market)
        if (!row || row.admission_id !== ids[input.markets.indexOf(market)] ||
            row.creator_id !== command.creatorId || row.merchant_id !== command.merchantId ||
            row.state !== 'SELECTED' || Number(row.association_version) !== associationVersion ||
            row.seller_establishment_country !== input.sellerEstablishmentCountry ||
            row.seller_legal_form !== input.sellerLegalForm ||
            row.seller_tax_residence_country !== input.sellerTaxResidenceCountry ||
            row.declared_by_user_id !== command.requestedByUserId) {
          throw new CreatorMarketDeclarationError('CONFLICT', 409)
        }
        return {
          marketCode: market,
          admissionId: String(row.admission_id),
          declarationVersion: Number(row.declaration_version),
          state: 'SELECTED' as const,
        }
      })
      await client.query('COMMIT')
      transactionOpen = false
      return { creatorId: command.creatorId, merchantId: command.merchantId, associationVersion, replayed: true, markets: resultMarkets }
    }

    const submittedAt = new Date(command.now).toISOString()
    const resultMarkets = []
    for (let index = 0; index < input.markets.length; index++) {
      const marketCode = input.markets[index]!
      const admissionId = ids[index]!
      const next = await client.query<Row>(
        `SELECT COALESCE(MAX(declaration_version), 0)::text AS latest
           FROM merchant_market_admissions
          WHERE creator_id=$1 AND market_code=$2`,
        [command.creatorId, marketCode],
      )
      const declarationVersion = Number(next.rows[0]?.latest ?? 0) + 1
      if (!Number.isSafeInteger(declarationVersion) || declarationVersion < 1) {
        throw new CreatorMarketDeclarationError('SERVICE_UNAVAILABLE', 503)
      }
      await client.query(
        `INSERT INTO merchant_market_admissions
          (admission_id, creator_id, merchant_id, market_code, state, association_version,
           declaration_version, seller_establishment_country, seller_legal_form,
           seller_tax_residence_country, declared_by_user_id, declaration_submitted_at,
           version, created_at, updated_at)
         VALUES ($1,$2,$3,$4,'SELECTED',$5,$6,$7,$8,$9,$10,$11,1,$11,$11)`,
        [admissionId, command.creatorId, command.merchantId, marketCode, associationVersion,
          declarationVersion, input.sellerEstablishmentCountry, input.sellerLegalForm,
          input.sellerTaxResidenceCountry, command.requestedByUserId, submittedAt],
      )
      resultMarkets.push({ marketCode, admissionId, declarationVersion, state: 'SELECTED' as const })
    }
    await client.query('COMMIT')
    transactionOpen = false
    return { creatorId: command.creatorId, merchantId: command.merchantId, associationVersion, replayed: false, markets: resultMarkets }
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    }
    if (error instanceof CreatorMarketDeclarationError) throw error
    const code = (error as { code?: unknown } | null)?.code
    if (code === '23505' || code === '23514') throw new CreatorMarketDeclarationError('CONFLICT', 409)
    throw new CreatorMarketDeclarationError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}


export type CreatorMarketReadResult = Readonly<{
  merchantId: string
  creatorId: string
  associationVersion: number
  markets: ReadonlyArray<{
    marketCode: string
    admissionId: string
    declarationVersion: number
    state: 'SELECTED' | 'REVIEW_REQUIRED' | 'ACTIVE' | 'SUSPENDED' | 'UNSUPPORTED'
    sellerEstablishmentCountry: string
    sellerLegalForm: string
    sellerTaxResidenceCountry: string
    submittedAt: string
    effectiveAt: string | null
    expiresAt: string | null
    version: number
  }>
}>

/** Return only the caller-owned merchant's latest safe market snapshots. */
export async function listCreatorMarketsPostgres(
  pool: W07WebhookPostgresPool,
  creatorId: string,
  merchantId: string,
): Promise<CreatorMarketReadResult> {
  if (!clean(creatorId, 128) || !clean(merchantId, 128) || !/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) {
    throw new CreatorMarketDeclarationError('VALIDATION_FAILED', 400)
  }
  let result: { rows: Row[] }
  try {
    result = await pool.query<Row>(
      `WITH current_association AS (
         SELECT DISTINCT ON (creator_id, merchant_id)
                creator_id, merchant_id, status, version
           FROM creator_merchant_associations
          WHERE creator_id=$1 AND merchant_id=$2
          ORDER BY creator_id, merchant_id, version DESC
       )
       SELECT a.creator_id, a.merchant_id, a.version::text AS association_version,
              m.status AS merchant_status,
              latest.admission_id, latest.market_code, latest.state,
              latest.declaration_version::text AS declaration_version,
              latest.seller_establishment_country, latest.seller_legal_form,
              latest.seller_tax_residence_country,
              latest.declaration_submitted_at, latest.effective_at, latest.expires_at,
              latest.version::text AS admission_version
         FROM current_association a
         JOIN merchant_profiles m ON m.merchant_id=a.merchant_id
         LEFT JOIN LATERAL (
           SELECT DISTINCT ON (market_code)
                  admission_id, market_code, state, declaration_version,
                  seller_establishment_country, seller_legal_form,
                  seller_tax_residence_country, declaration_submitted_at,
                  effective_at, expires_at, version
             FROM merchant_market_admissions
            WHERE creator_id=a.creator_id AND merchant_id=a.merchant_id
            ORDER BY market_code, declaration_version DESC, version DESC
         ) latest ON true
        WHERE a.status IN ('PENDING_REVIEW','ACTIVE')
          AND m.status IN ('PENDING','ACTIVE')
        ORDER BY latest.market_code NULLS LAST`,
      [creatorId, merchantId],
    )
  } catch {
    throw new CreatorMarketDeclarationError('SERVICE_UNAVAILABLE', 503)
  }
  const first = result.rows[0]
  if (!first) throw new CreatorMarketDeclarationError('RESOURCE_NOT_FOUND', 404)
  const associationVersion = Number(first.association_version)
  if (!Number.isSafeInteger(associationVersion) || associationVersion < 1) {
    throw new CreatorMarketDeclarationError('SERVICE_UNAVAILABLE', 503)
  }
  const markets = result.rows.filter((row) => typeof row.admission_id === 'string').map((row) => {
    const state = String(row.state)
    const declarationVersion = Number(row.declaration_version)
    const version = Number(row.admission_version)
    const submittedAt = row.declaration_submitted_at instanceof Date
      ? row.declaration_submitted_at.toISOString() : String(row.declaration_submitted_at)
    const effectiveAt = row.effective_at == null ? null :
      row.effective_at instanceof Date ? row.effective_at.toISOString() : String(row.effective_at)
    const expiresAt = row.expires_at == null ? null :
      row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at)
    if (!['SELECTED','REVIEW_REQUIRED','ACTIVE','SUSPENDED','UNSUPPORTED'].includes(state) ||
        !Number.isSafeInteger(declarationVersion) || declarationVersion < 1 ||
        !Number.isSafeInteger(version) || version < 1 ||
        typeof row.market_code !== 'string' ||
        typeof row.seller_establishment_country !== 'string' ||
        typeof row.seller_legal_form !== 'string' ||
        typeof row.seller_tax_residence_country !== 'string' ||
        !Number.isFinite(Date.parse(submittedAt))) {
      throw new CreatorMarketDeclarationError('SERVICE_UNAVAILABLE', 503)
    }
    return {
      marketCode: row.market_code,
      admissionId: String(row.admission_id),
      declarationVersion,
      state: state as CreatorMarketReadResult['markets'][number]['state'],
      sellerEstablishmentCountry: row.seller_establishment_country,
      sellerLegalForm: row.seller_legal_form,
      sellerTaxResidenceCountry: row.seller_tax_residence_country,
      submittedAt,
      effectiveAt,
      expiresAt,
      version,
    }
  })
  return { merchantId, creatorId, associationVersion, markets }
}
