import { sha256BytesToHex } from '../../W10-async/src/canonical-json-idempotency.js'
import { isCatalogMarketCode } from '../../../contracts/market/global-jurisdiction-code-runtime.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export class ArticleOfferError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'PRECONDITION_REQUIRED' | 'PRECONDITION_FAILED' | 'RESOURCE_NOT_FOUND' | 'CONFLICT' | 'INTEGRITY_VIOLATION' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}

export type ArticleOfferDraftInput = Readonly<{
  contentId: string
  creatorId: string
  ipId: string
  ipAuthoritySnapshotsJson: string
  contentVersion: string
  priceMinor: number
  currency: string
  territoryCodes: readonly string[]
}>

export type ArticleOfferCommand = Readonly<{
  actorId: string
  /** Canonical creator identity independently resolved by W03. */
  verifiedCreatorId: string
  idempotencyKey: string
  input: ArticleOfferDraftInput
  now: string
  requestId: string
  correlationId: string
}>

export type ArticleOfferVersion = Readonly<{
  offerId: string
  version: number
  contentId: string
  creatorId: string
  ipId: string
  ipAuthoritySnapshotsJson: string
  contentVersion: string
  priceMinor: number
  currency: string
  territoryCodes: readonly string[]
  rightsDecisionId: string | null
  rightsDecisionVersion: number | null
  priceDecisionRef: string | null
  createdBy: string
  createdAt: string
}>

export type ArticleOffer = Readonly<{
  offerId: string
  contentId: string
  creatorId: string
  currentVersion: number
  status: 'DRAFT' | 'RIGHTS_PENDING' | 'READY_TO_PUBLISH' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED' | 'EXPIRED' | 'REVOKED' | 'WITHDRAWN'
  version: number
  createdBy: string
  createdAt: string
  updatedAt: string
  offer: ArticleOfferVersion
  replayed: boolean
}>

type Row = Record<string, unknown>
const MAX_ID = 256
const isOfferTerritoryCode = (value: unknown): value is string => value === 'WORLDWIDE' || isCatalogMarketCode(value)
const clean = (value: unknown): value is string =>
  typeof value === 'string' && value === value.trim() && value.length > 0 &&
  value.length <= MAX_ID && !/[\u0000-\u001f\u007f]/.test(value)
const iso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value
const isJsonArray = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  try { return Array.isArray(JSON.parse(value)) } catch { return false }
}

function validateCommand(command: ArticleOfferCommand): void {
  const input = command.input
  if (!clean(command.actorId) || !clean(command.verifiedCreatorId) ||
      command.verifiedCreatorId !== input.creatorId || !clean(command.idempotencyKey) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey) ||
      !clean(command.requestId) || !clean(command.correlationId) || !iso(command.now) ||
      !input || !clean(input.contentId) || !clean(input.creatorId) || !clean(input.ipId) ||
      typeof input.ipAuthoritySnapshotsJson !== 'string' || input.ipAuthoritySnapshotsJson.length < 2 || input.ipAuthoritySnapshotsJson.length > 32768 ||
      !isJsonArray(input.ipAuthoritySnapshotsJson) || !clean(input.contentVersion) ||
      !Number.isSafeInteger(input.priceMinor) || input.priceMinor < 1 || input.priceMinor > 2_147_483_647 ||
      typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency) ||
      !Array.isArray(input.territoryCodes) || input.territoryCodes.length < 1 ||
      input.territoryCodes.length > 50 || !input.territoryCodes.every(isOfferTerritoryCode) ||
      new Set(input.territoryCodes).size !== input.territoryCodes.length) {
    throw new ArticleOfferError('VALIDATION_FAILED', 400)
  }
}

const digest = async (value: string): Promise<string> => {
  try {
    return await sha256BytesToHex(new TextEncoder().encode(value))
  } catch {
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  }
}

const readVersion = async (pool: Pick<W07WebhookPostgresPool, 'query'>, offerId: string, version: number): Promise<ArticleOfferVersion> => {
  const result = await pool.query<Row>(
    `SELECT v.offer_id, v.offer_version, o.content_id, o.creator_id, v.content_version,
            v.ip_id, v.ip_authority_snapshots_json, v.price_minor, v.currency, v.territory_codes_json, v.rights_decision_id,
            v.rights_decision_version, v.price_decision_ref, v.created_by,
            to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
       FROM article_offer_versions v
       JOIN article_offers o ON o.offer_id=v.offer_id
      WHERE v.offer_id=$1 AND v.offer_version=$2`,
    [offerId, version],
  )
  const row = result.rows[0]
  if (!row) throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
  let territories: unknown
  try { territories = JSON.parse(String(row.territory_codes_json)) } catch {
    throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
  }
  if (!Array.isArray(territories) || !territories.every(isOfferTerritoryCode)) {
    throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
  }
  return {
    offerId: String(row.offer_id), version: Number(row.offer_version),
    contentId: String(row.content_id), creatorId: String(row.creator_id),
    ipId: String(row.ip_id), ipAuthoritySnapshotsJson: String(row.ip_authority_snapshots_json),
    contentVersion: String(row.content_version), priceMinor: Number(row.price_minor),
    currency: String(row.currency), territoryCodes: territories as string[],
    rightsDecisionId: row.rights_decision_id === null ? null : String(row.rights_decision_id),
    rightsDecisionVersion: row.rights_decision_version === null ? null : Number(row.rights_decision_version),
    priceDecisionRef: row.price_decision_ref === null ? null : String(row.price_decision_ref),
    createdBy: String(row.created_by), createdAt: String(row.created_at),
  }
}

/** Create a private draft. Caller must supply creator/content identity resolved by trusted W01/W03 boundaries. */
export async function createArticleOfferDraftPostgres(
  pool: W07WebhookPostgresPool, command: ArticleOfferCommand,
): Promise<ArticleOffer> {
  validateCommand(command)
  const input = command.input
  const canonicalInput = JSON.stringify({
    contentId: input.contentId, creatorId: input.creatorId, ipId: input.ipId, ipAuthoritySnapshotsJson: input.ipAuthoritySnapshotsJson, contentVersion: input.contentVersion,
    priceMinor: input.priceMinor, currency: input.currency, territoryCodes: [...input.territoryCodes].sort(),
  })
  const fingerprint = await digest(canonicalInput)
  const keyHash = await digest(command.idempotencyKey)
  const offerId = 'aof_' + await digest(command.actorId + '\u0000' + command.idempotencyKey)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [command.actorId + '\u0000' + keyHash])
    const prior = await client.query<Row>(
      `SELECT request_fingerprint, offer_id, offer_version
         FROM article_offer_idempotency_receipts
        WHERE actor_id=$1 AND idempotency_key_hash=$2 FOR UPDATE`,
      [command.actorId, keyHash],
    )
    if (prior.rows[0]) {
      const row = prior.rows[0]
      if (row.request_fingerprint !== fingerprint) throw new ArticleOfferError('CONFLICT', 409)
      const offerIdExisting = String(row.offer_id)
      const version = Number(row.offer_version)
      const aggregate = await client.query<Row>(
        `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
           FROM article_offers WHERE offer_id=$1`,
        [offerIdExisting],
      )
      const offer = aggregate.rows[0]
      if (!offer) throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
      const versionResult = await client.query<Row>(
        `SELECT offer_id, offer_version, $2::text AS content_id, $3::text AS creator_id,
                content_version, ip_id, ip_authority_snapshots_json, price_minor, currency, territory_codes_json, rights_decision_id,
                rights_decision_version, price_decision_ref, created_by,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
           FROM article_offer_versions WHERE offer_id=$1 AND offer_version=$4`,
        [offerIdExisting, String(offer.content_id), String(offer.creator_id), version],
      )
      const v = versionResult.rows[0]
      if (!v) throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
      const versionData = await readVersionFromRow(v)
      await client.query('COMMIT'); open = false
      return { offerId: String(offer.offer_id), contentId: String(offer.content_id), creatorId: String(offer.creator_id),
        currentVersion: Number(offer.current_version), status: String(offer.status) as ArticleOffer['status'],
        version: Number(offer.version), createdBy: String(offer.created_by), createdAt: String(offer.created_at),
        updatedAt: String(offer.updated_at), offer: versionData, replayed: true }
    }

    await client.query(
      `INSERT INTO article_offers
        (offer_id, content_id, creator_id, current_version, status, version, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,1,'DRAFT',1,$4,$5::timestamptz,$5::timestamptz)`,
      [offerId, input.contentId, input.creatorId, command.actorId, command.now],
    )
    await client.query(
      `INSERT INTO article_offer_versions
        (offer_id, offer_version, content_version, ip_id, ip_authority_snapshots_json, price_minor, currency, territory_codes_json,
         created_by, created_at)
       VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)`,
      [offerId, input.contentVersion, input.ipId, input.ipAuthoritySnapshotsJson, input.priceMinor, input.currency,
        JSON.stringify([...input.territoryCodes].sort()), command.actorId, command.now],
    )
    await client.query(
      `INSERT INTO article_offer_audit
        (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
         request_id, correlation_id, occurred_at)
       VALUES ($1,$2,1,$3,'CREATED',NULL,'DRAFT',$4,$5,$6::timestamptz)`,
      ['aoe_' + await digest(offerId + '\u0000CREATED'), offerId, command.actorId,
        command.requestId, command.correlationId, command.now],
    )
    await client.query(
      `INSERT INTO article_offer_idempotency_receipts
        (receipt_id, actor_id, idempotency_key_hash, request_fingerprint, offer_id,
         offer_version, response_json, created_at)
       VALUES ($1,$2,$3,$4,$5,1,$6::jsonb,$7::timestamptz)`,
      ['aor_' + await digest(command.actorId + '\u0000' + keyHash), command.actorId,
        keyHash, fingerprint, offerId, JSON.stringify({ offerId, version: 1 }), command.now],
    )
    await client.query('COMMIT'); open = false
    return {
      offerId, contentId: input.contentId, creatorId: input.creatorId, currentVersion: 1,
      status: 'DRAFT', version: 1, createdBy: command.actorId, createdAt: command.now,
      updatedAt: command.now,
      offer: { offerId, version: 1, contentId: input.contentId, creatorId: input.creatorId,
        ipId: input.ipId, ipAuthoritySnapshotsJson: input.ipAuthoritySnapshotsJson,
        contentVersion: input.contentVersion, priceMinor: input.priceMinor, currency: input.currency,
        territoryCodes: [...input.territoryCodes].sort(), rightsDecisionId: null,
        rightsDecisionVersion: null, priceDecisionRef: null, createdBy: command.actorId, createdAt: command.now },
      replayed: false,
    }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof ArticleOfferError) throw error
    if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === '23505') {
      throw new ArticleOfferError('CONFLICT', 409)
    }
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  } finally { client.release() }
}

async function readVersionFromRow(row: Row): Promise<ArticleOfferVersion> {
  let territories: unknown
  try { territories = JSON.parse(String(row.territory_codes_json)) } catch {
    throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
  }
  if (!Array.isArray(territories) || !territories.every(isOfferTerritoryCode)) {
    throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
  }
  return {
    offerId: String(row.offer_id), version: Number(row.offer_version),
    contentId: String(row.content_id), creatorId: String(row.creator_id),
    ipId: String(row.ip_id), ipAuthoritySnapshotsJson: String(row.ip_authority_snapshots_json),
    contentVersion: String(row.content_version), priceMinor: Number(row.price_minor),
    currency: String(row.currency), territoryCodes: territories as string[],
    rightsDecisionId: row.rights_decision_id === null ? null : String(row.rights_decision_id),
    rightsDecisionVersion: row.rights_decision_version === null ? null : Number(row.rights_decision_version),
    priceDecisionRef: row.price_decision_ref === null ? null : String(row.price_decision_ref),
    createdBy: String(row.created_by), createdAt: String(row.created_at),
  }
}

/** Public buyer read: only ACTIVE offers and their immutable current version are exposed. */
export async function getPublicArticleOfferPostgres(
  pool: W07WebhookPostgresPool, offerId: string,
): Promise<ArticleOffer> {
  if (!clean(offerId)) throw new ArticleOfferError('VALIDATION_FAILED', 400)
  try {
    const result = await pool.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
         FROM article_offers WHERE offer_id=$1 AND status='ACTIVE'`,
      [offerId],
    )
    const row = result.rows[0]
    if (!row) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    const offer = await readVersion(pool, offerId, Number(row.current_version))
    if (!offer.rightsDecisionId || !offer.rightsDecisionVersion) {
      throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
    }
    return {
      offerId, contentId: String(row.content_id), creatorId: String(row.creator_id),
      currentVersion: Number(row.current_version), status: 'ACTIVE',
      version: Number(row.version), createdBy: String(row.created_by),
      createdAt: String(row.created_at), updatedAt: String(row.updated_at),
      offer, replayed: false,
    }
  } catch (error) {
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  }
}

/** Read only an offer owned by the authenticated creator; callers never receive unpublished drafts from this path. */
export async function getOwnedArticleOfferPostgres(
  pool: W07WebhookPostgresPool, creatorId: string, offerId: string,
): Promise<ArticleOffer> {
  if (!clean(creatorId) || !clean(offerId)) throw new ArticleOfferError('VALIDATION_FAILED', 400)
  try {
    const result = await pool.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
         FROM article_offers WHERE offer_id=$1 AND creator_id=$2`,
      [offerId, creatorId],
    )
    const row = result.rows[0]
    if (!row) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    const offer = await readVersion(pool, offerId, Number(row.current_version))
    return { offerId, contentId: String(row.content_id), creatorId, currentVersion: Number(row.current_version),
      status: String(row.status) as ArticleOffer['status'], version: Number(row.version),
      createdBy: String(row.created_by), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
      offer, replayed: false }
  } catch (error) {
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  }
}


export type ReviseArticleOfferCommand = Readonly<{
  actorId: string
  verifiedCreatorId: string
  offerId: string
  expectedVersion: number
  input: Omit<ArticleOfferDraftInput, 'creatorId' | 'contentId'> & { contentId?: string; creatorId?: string }
  now: string
  requestId: string
  correlationId: string
}>

/** Append a new immutable version using optimistic concurrency; publication remains a separate gated operation. */
export async function reviseArticleOfferPostgres(
  pool: W07WebhookPostgresPool, command: ReviseArticleOfferCommand,
): Promise<ArticleOffer> {
  if (!clean(command.actorId) || !clean(command.verifiedCreatorId) || !clean(command.offerId) || !iso(command.now) ||
      !clean(command.requestId) || !clean(command.correlationId) ||
      !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1) {
    throw new ArticleOfferError('VALIDATION_FAILED', 400)
  }
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    const locked = await client.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM article_offers WHERE offer_id=$1 FOR UPDATE`,
      [command.offerId],
    )
    const current = locked.rows[0]
    if (!current) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    if (String(current.creator_id) !== command.verifiedCreatorId) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    if (Number(current.version) !== command.expectedVersion) throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    if (Date.parse(command.now) < Date.parse(String(current.created_at))) throw new ArticleOfferError('VALIDATION_FAILED', 400)
    if (!['DRAFT', 'RIGHTS_PENDING', 'READY_TO_PUBLISH'].includes(String(current.status))) {
      throw new ArticleOfferError('CONFLICT', 409)
    }
    const input = command.input
    const contentId = input.contentId ?? String(current.content_id)
    const creatorId = input.creatorId ?? String(current.creator_id)
    if (contentId !== String(current.content_id) || creatorId !== String(current.creator_id) ||
        !clean(input.ipId) || typeof input.ipAuthoritySnapshotsJson !== 'string' || input.ipAuthoritySnapshotsJson.length < 2 || input.ipAuthoritySnapshotsJson.length > 32768 ||
        !isJsonArray(input.ipAuthoritySnapshotsJson) || !clean(input.contentVersion) || !Number.isSafeInteger(input.priceMinor) ||
        input.priceMinor < 1 || input.priceMinor > 2_147_483_647 ||
        typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency) ||
        !Array.isArray(input.territoryCodes) || input.territoryCodes.length < 1 ||
        input.territoryCodes.length > 50 || !input.territoryCodes.every(isOfferTerritoryCode) ||
        new Set(input.territoryCodes).size !== input.territoryCodes.length) {
      throw new ArticleOfferError('VALIDATION_FAILED', 400)
    }
    const nextVersion = Number(current.current_version) + 1
    const nextAggregateVersion = Number(current.version) + 1
    await client.query(
      `INSERT INTO article_offer_versions
        (offer_id, offer_version, content_version, ip_id, ip_authority_snapshots_json, price_minor, currency, territory_codes_json,
         created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz)`,
      [command.offerId, nextVersion, input.contentVersion, input.ipId, input.ipAuthoritySnapshotsJson, input.priceMinor, input.currency,
        JSON.stringify([...input.territoryCodes].sort()), command.actorId, command.now],
    )
    await client.query(
      `UPDATE article_offers
          SET current_version=$2, status='DRAFT', version=$3, updated_at=$4::timestamptz
        WHERE offer_id=$1 AND version=$5`,
      [command.offerId, nextVersion, nextAggregateVersion, command.now, command.expectedVersion],
    )
    await client.query(
      `INSERT INTO article_offer_audit
        (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
         request_id, correlation_id, occurred_at)
       VALUES ($1,$2,$3,$4,'REVISED',$5,'DRAFT',$6,$7,$8::timestamptz)`,
      ['aoe_' + await digest(command.offerId + '\u0000REVISED\u0000' + nextVersion),
        command.offerId, nextVersion, command.actorId, String(current.status),
        command.requestId, command.correlationId, command.now],
    )
    const versionRow = await client.query<Row>(
      `SELECT v.offer_id, v.offer_version, o.content_id, o.creator_id, v.content_version,
              v.ip_id, v.ip_authority_snapshots_json, v.price_minor, v.currency, v.territory_codes_json, v.rights_decision_id,
              v.rights_decision_version, v.price_decision_ref, v.created_by,
              to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM article_offer_versions v JOIN article_offers o ON o.offer_id=v.offer_id
        WHERE v.offer_id=$1 AND v.offer_version=$2`,
      [command.offerId, nextVersion],
    )
    if (!versionRow.rows[0]) throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
    const offer = await readVersionFromRow(versionRow.rows[0])
    await client.query('COMMIT'); open = false
    return { offerId: command.offerId, contentId: String(current.content_id),
      creatorId: String(current.creator_id), currentVersion: nextVersion, status: 'DRAFT',
      version: nextAggregateVersion, createdBy: String(current.created_by),
      createdAt: String(current.created_at), updatedAt: command.now, offer, replayed: false }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  } finally { client.release() }
}


export type ArticleOfferRightsVerifier = Readonly<{
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
}>

export type PublishArticleOfferCommand = Readonly<{
  pool: W07WebhookPostgresPool
  w06: ArticleOfferRightsVerifier
  actorId: string
  verifiedCreatorId: string
  offerId: string
  expectedVersion: number
  idempotencyKey: string
  now: string
  requestId: string
  correlationId: string
}>

/**
 * Publish only after W06 independently confirms the exact current commercial
 * rights decision for every territory. Publication appends a new immutable
 * version; it never edits the draft snapshot in place.
 */
export async function markArticleOfferRightsPendingPostgres(
  pool: W07WebhookPostgresPool,
  command: Readonly<{
    actorId: string; verifiedCreatorId: string; offerId: string; expectedVersion: number;
    rightsRequestId: string; now: string; requestId: string; correlationId: string;
  }>,
): Promise<ArticleOffer> {
  if (!clean(command.actorId) || !clean(command.verifiedCreatorId) || !clean(command.offerId) ||
      !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 ||
      !/^rlrq_[A-Za-z0-9_-]{12,100}$/.test(command.rightsRequestId) ||
      !iso(command.now) || !clean(command.requestId) || !clean(command.correlationId)) {
    throw new ArticleOfferError('VALIDATION_FAILED', 400)
  }
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    const locked = await client.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
              to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
         FROM article_offers WHERE offer_id=$1 FOR UPDATE`,
      [command.offerId],
    )
    const current = locked.rows[0]
    if (!current || String(current.creator_id) !== command.verifiedCreatorId) {
      throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    }
    if (String(current.status) === 'RIGHTS_PENDING') {
      const existing = await readVersion(client, command.offerId, Number(current.current_version))
      await client.query('COMMIT'); open = false
      return { offerId: command.offerId, contentId: String(current.content_id), creatorId: String(current.creator_id),
        currentVersion: Number(current.current_version), status: 'RIGHTS_PENDING', version: Number(current.version),
        createdBy: String(current.created_by), createdAt: String(current.created_at),
        updatedAt: String(current.updated_at), offer: existing, replayed: true }
    }
    if (Number(current.version) !== command.expectedVersion) {
      throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    }
    if (String(current.status) !== 'DRAFT') throw new ArticleOfferError('CONFLICT', 409)
    const nextVersion = Number(current.version) + 1
    await client.query(
      `UPDATE article_offers SET status='RIGHTS_PENDING', version=$2, updated_at=$3::timestamptz
        WHERE offer_id=$1 AND version=$4`,
      [command.offerId, nextVersion, command.now, command.expectedVersion],
    )
    await client.query(
      `INSERT INTO article_offer_audit
        (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
         request_id, correlation_id, occurred_at, metadata_json)
       VALUES ($1,$2,$3,$4,'RIGHTS_SUBMITTED','DRAFT','RIGHTS_PENDING',$5,$6,$7::timestamptz,$8::jsonb)`,
      ['aoe_' + await digest(command.offerId + '\u0000RIGHTS_SUBMITTED\u0000' + nextVersion),
        command.offerId, Number(current.current_version), command.actorId, command.requestId,
        command.correlationId, command.now, JSON.stringify({ rightsRequestId: command.rightsRequestId })],
    )
    const offer = await readVersion(client, command.offerId, Number(current.current_version))
    await client.query('COMMIT'); open = false
    return { offerId: command.offerId, contentId: String(current.content_id), creatorId: String(current.creator_id),
      currentVersion: Number(current.current_version), status: 'RIGHTS_PENDING', version: nextVersion,
      createdBy: String(current.created_by), createdAt: String(current.created_at),
      updatedAt: command.now, offer, replayed: false }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  } finally { client.release() }
}

export async function suspendArticleOfferPostgres(
  pool: W07WebhookPostgresPool,
  command: Readonly<{
    actorId: string; verifiedCreatorId: string; offerId: string; expectedVersion: number;
    idempotencyKey: string; reasonCode: string; now: string; requestId: string; correlationId: string;
  }>,
): Promise<ArticleOffer> {
  if (!clean(command.actorId) || !clean(command.verifiedCreatorId) || !clean(command.offerId) ||
      !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey) ||
      !/^[A-Za-z0-9._-]{1,128}$/.test(command.reasonCode) ||
      !iso(command.now) || !clean(command.requestId) || !clean(command.correlationId)) {
    throw new ArticleOfferError('VALIDATION_FAILED', 400)
  }
  const fingerprint = await digest(JSON.stringify({
    offerId: command.offerId, expectedVersion: command.expectedVersion, reasonCode: command.reasonCode,
  }))
  const keyHash = await digest(command.idempotencyKey)
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [command.actorId + '\u0000' + keyHash])
    const prior = await client.query<Row>(
      `SELECT request_fingerprint, offer_id, offer_version
         FROM article_offer_idempotency_receipts
        WHERE actor_id=$1 AND idempotency_key_hash=$2 FOR UPDATE`,
      [command.actorId, keyHash],
    )
    if (prior.rows[0]) {
      const receipt = prior.rows[0]
      if (receipt.request_fingerprint !== fingerprint || receipt.offer_id !== command.offerId) {
        throw new ArticleOfferError('CONFLICT', 409)
      }
      const aggregateResult = await client.query<Row>(
        `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
           FROM article_offers WHERE offer_id=$1`,
        [command.offerId],
      )
      const aggregate = aggregateResult.rows[0]
      if (!aggregate || String(aggregate.creator_id) !== command.verifiedCreatorId) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
      const offer = await readVersion(client, command.offerId, Number(receipt.offer_version))
      await client.query('COMMIT'); open = false
      return { offerId: command.offerId, contentId: String(aggregate.content_id), creatorId: String(aggregate.creator_id),
        currentVersion: Number(aggregate.current_version), status: String(aggregate.status) as ArticleOffer['status'],
        version: Number(aggregate.version), createdBy: String(aggregate.created_by),
        createdAt: String(aggregate.created_at), updatedAt: String(aggregate.updated_at), offer, replayed: true }
    }
    const locked = await client.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM article_offers WHERE offer_id=$1 FOR UPDATE`,
      [command.offerId],
    )
    const current = locked.rows[0]
    if (!current || String(current.creator_id) !== command.verifiedCreatorId) throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    if (Number(current.version) !== command.expectedVersion) throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    if (String(current.status) !== 'ACTIVE') throw new ArticleOfferError('CONFLICT', 409)
    const nextVersion = Number(current.version) + 1
    await client.query(
      `UPDATE article_offers SET status='SUSPENDED', version=$2, updated_at=$3::timestamptz
        WHERE offer_id=$1 AND version=$4`,
      [command.offerId, nextVersion, command.now, command.expectedVersion],
    )
    await client.query(
      `INSERT INTO article_offer_audit
        (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
         request_id, correlation_id, occurred_at, metadata_json)
       VALUES ($1,$2,$3,$4,'SUSPENDED','ACTIVE','SUSPENDED',$5,$6,$7::timestamptz,$8::jsonb)`,
      ['aoe_' + await digest(command.offerId + '\u0000SUSPENDED\u0000' + nextVersion),
        command.offerId, Number(current.current_version), command.actorId, command.requestId,
        command.correlationId, command.now, JSON.stringify({ reasonCode: command.reasonCode })],
    )
    await client.query(
      `INSERT INTO article_offer_idempotency_receipts
        (receipt_id, actor_id, idempotency_key_hash, request_fingerprint, offer_id,
         offer_version, response_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz)`,
      ['aor_' + await digest(command.actorId + '\u0000' + keyHash), command.actorId,
        keyHash, fingerprint, command.offerId, Number(current.current_version),
        JSON.stringify({ offerId: command.offerId, status: 'SUSPENDED', version: nextVersion }), command.now],
    )
    const offer = await readVersion(client, command.offerId, Number(current.current_version))
    await client.query('COMMIT'); open = false
    return { offerId: command.offerId, contentId: String(current.content_id), creatorId: String(current.creator_id),
      currentVersion: Number(current.current_version), status: 'SUSPENDED', version: nextVersion,
      createdBy: String(current.created_by), createdAt: String(current.created_at),
      updatedAt: command.now, offer, replayed: false }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  } finally { client.release() }
}

export async function publishArticleOfferPostgres(
  command: PublishArticleOfferCommand,
): Promise<ArticleOffer> {
  if (!clean(command.actorId) || !clean(command.verifiedCreatorId) ||
      !clean(command.offerId) ||
      !Number.isSafeInteger(command.expectedVersion) || command.expectedVersion < 1 ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(command.idempotencyKey) ||
      !iso(command.now) || !clean(command.requestId) || !clean(command.correlationId) ||
      !command.w06 || typeof command.w06.fetch !== 'function') {
    throw new ArticleOfferError('VALIDATION_FAILED', 400)
  }
  const fingerprint = await digest(JSON.stringify({
    offerId: command.offerId, expectedVersion: command.expectedVersion,
  }))
  const keyHash = await digest(command.idempotencyKey)
  const client = await command.pool.connect()
  let open = false
  try {
    await client.query('BEGIN'); open = true
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      command.actorId + '\\u0000' + keyHash,
    ])
    const prior = await client.query<Row>(
      `SELECT request_fingerprint, offer_id, offer_version, response_json
         FROM article_offer_idempotency_receipts
        WHERE actor_id=$1 AND idempotency_key_hash=$2 FOR UPDATE`,
      [command.actorId, keyHash],
    )
    if (prior.rows[0]) {
      const receipt = prior.rows[0]
      if (receipt.request_fingerprint !== fingerprint || receipt.offer_id !== command.offerId) {
        throw new ArticleOfferError('CONFLICT', 409)
      }
      const aggregateResult = await client.query<Row>(
        `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
                to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
                to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
           FROM article_offers WHERE offer_id=$1`,
        [command.offerId],
      )
      const aggregate = aggregateResult.rows[0]
      if (!aggregate || String(aggregate.creator_id) !== command.verifiedCreatorId) {
        throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
      }
      let replay: unknown
      try { replay = typeof receipt.response_json === 'string' ? JSON.parse(receipt.response_json) : receipt.response_json }
      catch { throw new ArticleOfferError('INTEGRITY_VIOLATION', 500) }
      if (!replay || typeof replay !== 'object' || Array.isArray(replay)) {
        throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
      }
      const replayData = replay as Record<string, unknown>
      if (replayData.status !== 'ACTIVE' || !Number.isSafeInteger(replayData.version) ||
          !Number.isSafeInteger(replayData.currentVersion)) {
        throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
      }
      const offer = await readVersion(client, command.offerId, Number(receipt.offer_version))
      await client.query('COMMIT'); open = false
      return {
        offerId: command.offerId, contentId: String(aggregate.content_id), creatorId: String(aggregate.creator_id),
        currentVersion: Number(replayData.currentVersion), status: 'ACTIVE',
        version: Number(replayData.version), createdBy: String(aggregate.created_by),
        createdAt: String(aggregate.created_at), updatedAt: String(aggregate.updated_at),
        offer, replayed: true,
      }
    }

    const locked = await client.query<Row>(
      `SELECT offer_id, content_id, creator_id, current_version, status, version, created_by,
              to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM article_offers WHERE offer_id=$1 FOR UPDATE`,
      [command.offerId],
    )
    const current = locked.rows[0]
    if (!current || String(current.creator_id) !== command.verifiedCreatorId) {
      throw new ArticleOfferError('RESOURCE_NOT_FOUND', 404)
    }
    if (Number(current.version) !== command.expectedVersion) {
      throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    }
    if (String(current.status) !== 'RIGHTS_PENDING' && String(current.status) !== 'READY_TO_PUBLISH') {
      throw new ArticleOfferError('CONFLICT', 409)
    }
    const versionResult = await client.query<Row>(
      `SELECT v.offer_id, v.offer_version, o.content_id, o.creator_id, v.content_version,
              v.ip_id, v.ip_authority_snapshots_json, v.price_minor, v.currency, v.territory_codes_json, v.rights_decision_id,
              v.rights_decision_version, v.price_decision_ref, v.created_by,
              to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
         FROM article_offer_versions v JOIN article_offers o ON o.offer_id=v.offer_id
        WHERE v.offer_id=$1 AND v.offer_version=$2`,
      [command.offerId, Number(current.current_version)],
    )
    if (!versionResult.rows[0]) throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
    const draft = await readVersionFromRow(versionResult.rows[0])
    if (draft.rightsDecisionId !== null || draft.rightsDecisionVersion !== null) {
      throw new ArticleOfferError('INTEGRITY_VIOLATION', 500)
    }
    if (!/^[1-9][0-9]*$/.test(draft.contentVersion) ||
        !Number.isSafeInteger(Number(draft.contentVersion))) {
      throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    }

    let approvedDecisionId: string | null = null
    let approvedDecisionVersion: number | null = null
    for (const territoryCode of draft.territoryCodes) {
      let response: Response
      try {
        response = await command.w06.fetch(new Request(
          'https://luckread-w06.internal/internal/rights-commercial-licenses/verify',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'X-LuckRead-Caller': 'W07',
              'X-LuckRead-Transport-Version': '1.0',
              'X-LuckRead-Principal-User-Id': 'W07',
              'X-LuckRead-Correlation-Id': command.correlationId,
              'X-LuckRead-Request-Id': command.requestId,
            },
            body: JSON.stringify({
              workRef: draft.contentId,
              contentVersion: Number(draft.contentVersion),
              licensorRef: draft.creatorId,
              territoryCode,
            }),
          },
        ))
      } catch {
        throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
      }
      if (!response.ok) throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
      const envelope: unknown = await response.json().catch(() => null)
      const data = envelope && typeof envelope === 'object' && !Array.isArray(envelope)
        ? (envelope as Record<string, unknown>).data
        : null
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
      }
      const decision = data as Record<string, unknown>
      if (decision.verified !== true || typeof decision.decisionId !== 'string' ||
          !clean(decision.decisionId) || !Number.isSafeInteger(decision.requestVersion) ||
          Number(decision.requestVersion) < 1 || decision.workRef !== draft.contentId ||
          decision.contentVersion !== Number(draft.contentVersion) ||
          decision.licensorRef !== draft.creatorId ||
          decision.useCase !== 'SINGLE_ARTICLE_SALE' ||
          decision.territoryCode !== territoryCode) {
        throw new ArticleOfferError('PRECONDITION_FAILED', 412)
      }
      if (approvedDecisionId === null) {
        approvedDecisionId = decision.decisionId
        approvedDecisionVersion = Number(decision.requestVersion)
      } else if (approvedDecisionId !== decision.decisionId ||
                 approvedDecisionVersion !== Number(decision.requestVersion)) {
        throw new ArticleOfferError('PRECONDITION_FAILED', 412)
      }
    }
    if (!approvedDecisionId || !approvedDecisionVersion) {
      throw new ArticleOfferError('PRECONDITION_FAILED', 412)
    }

    const nextVersion = Number(current.current_version) + 1
    const rightsPending = String(current.status) === 'RIGHTS_PENDING'
    const readyAggregateVersion = Number(current.version) + (rightsPending ? 1 : 0)
    const nextAggregateVersion = readyAggregateVersion + 1
    await client.query(
      `INSERT INTO article_offer_versions
        (offer_id, offer_version, content_version, ip_id, ip_authority_snapshots_json, price_minor, currency, territory_codes_json,
         rights_decision_id, rights_decision_version, price_decision_ref, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::timestamptz)`,
      [command.offerId, nextVersion, draft.contentVersion, draft.ipId, draft.ipAuthoritySnapshotsJson,
        draft.priceMinor, draft.currency, JSON.stringify([...draft.territoryCodes].sort()), approvedDecisionId,
        approvedDecisionVersion, draft.priceDecisionRef, command.actorId, command.now],
    )
    if (rightsPending) {
      await client.query(
        `UPDATE article_offers SET status='READY_TO_PUBLISH', version=$2, updated_at=$3::timestamptz
          WHERE offer_id=$1 AND version=$4`,
        [command.offerId, readyAggregateVersion, command.now, command.expectedVersion],
      )
      await client.query(
        `INSERT INTO article_offer_audit
          (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
           request_id, correlation_id, occurred_at, metadata_json)
         VALUES ($1,$2,$3,$4,'RIGHTS_APPROVED','RIGHTS_PENDING','READY_TO_PUBLISH',$5,$6,$7::timestamptz,$8::jsonb)`,
        ['aoe_' + await digest(command.offerId + '\\u0000RIGHTS_APPROVED\\u0000' + readyAggregateVersion),
          command.offerId, Number(current.current_version), command.actorId, command.requestId,
          command.correlationId, command.now,
          JSON.stringify({ rightsDecisionId: approvedDecisionId, rightsDecisionVersion: approvedDecisionVersion })],
      )
    }
    await client.query(
      `UPDATE article_offers
          SET current_version=$2, status='ACTIVE', version=$3, updated_at=$4::timestamptz
        WHERE offer_id=$1 AND version=$5`,
      [command.offerId, nextVersion, nextAggregateVersion, command.now, readyAggregateVersion],
    )
    await client.query(
      `INSERT INTO article_offer_audit
        (event_id, offer_id, offer_version, actor_id, operation, from_status, to_status,
         request_id, correlation_id, occurred_at, metadata_json)
       VALUES ($1,$2,$3,$4,'PUBLISHED','READY_TO_PUBLISH','ACTIVE',$5,$6,$7::timestamptz,$8::jsonb)`,
      ['aoe_' + await digest(command.offerId + '\\u0000PUBLISHED\\u0000' + nextVersion),
        command.offerId, nextVersion, command.actorId, command.requestId,
        command.correlationId, command.now,
        JSON.stringify({ rightsDecisionId: approvedDecisionId, rightsDecisionVersion: approvedDecisionVersion })],
    )
    const published: ArticleOfferVersion = {
      ...draft, version: nextVersion, rightsDecisionId: approvedDecisionId,
      rightsDecisionVersion: approvedDecisionVersion, createdBy: command.actorId,
      createdAt: command.now,
    }
    await client.query(
      `INSERT INTO article_offer_idempotency_receipts
        (receipt_id, actor_id, idempotency_key_hash, request_fingerprint, offer_id,
         offer_version, response_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::timestamptz)`,
      ['aor_' + await digest(command.actorId + '\\u0000' + keyHash), command.actorId,
        keyHash, fingerprint, command.offerId, nextVersion,
        JSON.stringify({ status: 'ACTIVE', version: nextAggregateVersion, currentVersion: nextVersion }),
        command.now],
    )
    await client.query('COMMIT'); open = false
    return {
      offerId: command.offerId, contentId: draft.contentId, creatorId: draft.creatorId,
      currentVersion: nextVersion, status: 'ACTIVE', version: nextAggregateVersion,
      createdBy: String(current.created_by), createdAt: String(current.created_at),
      updatedAt: command.now, offer: published, replayed: false,
    }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof ArticleOfferError) throw error
    throw new ArticleOfferError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}
