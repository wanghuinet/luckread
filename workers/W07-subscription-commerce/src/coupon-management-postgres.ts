import { generateCouponCode, digestCouponCode } from './coupon-code.js'
import { CouponReservationError } from './coupon-reservations-postgres.js'
import { SubscriptionRuntimeError, validatePrincipal } from './subscription-runtime.js'
import type { W07WebhookPostgresClient, W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type CouponProductType = 'MEMBERSHIP_PLAN' | 'SINGLE_ARTICLE'
export type CouponIssuerType = 'CREATOR' | 'PLATFORM'
export type CouponDefinitionStatus = 'DRAFT' | 'PUBLISHED' | 'SUSPENDED' | 'EXPIRED' | 'REVOKED'

export type CouponDefinitionInput = Readonly<{
  issuerType: CouponIssuerType
  issuerId: string
  creatorId: string | null
  productType: CouponProductType
  scopeRef: string
  currency: string
  discount:
    | Readonly<{ method: 'FIXED_AMOUNT'; amountMinor: number }>
    | Readonly<{ method: 'PERCENT_BPS'; basisPoints: number }>
  minimumSubtotalMinor: number
  maximumRedemptions: number | null
  perBuyerLimit: number
  eligibleBuyerRules: Readonly<Record<string, never>>
  refundPolicy: 'NO_RESTORE'
  startsAt: string
  endsAt: string
}>

export type CouponDefinitionResult = Readonly<{
  couponId: string
  issuerType: CouponIssuerType
  issuerId: string
  version: number
  definitionVersion: number
  status: CouponDefinitionStatus
  productType: CouponProductType
  scopeRef: string
  currency: string
  discountMethod: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  discountValue: number
  minimumSubtotalMinor: number
  maximumRedemptions: number | null
  perBuyerLimit: number
  startsAt: string
  endsAt: string
  refundPolicy: 'NO_RESTORE'
  code: string | null
  codeAvailableOnce: boolean
  replayed: boolean
}>

type CouponDefinitionRow = Readonly<{
  coupon_id: string
  issuer_type: CouponIssuerType
  issuer_id: string
  current_version: number
  status: CouponDefinitionStatus
  version: number | string
  code_digest: string
}>

type CouponVersionRow = Readonly<{
  coupon_id: string
  coupon_version: number
  creator_id: string | null
  product_type: CouponProductType
  scope_ref: string
  currency: string
  discount_method: 'FIXED_AMOUNT' | 'PERCENT_BPS'
  fixed_amount_minor: number | string | null
  percentage_basis_points: number | null
  minimum_subtotal_minor: number | string
  maximum_redemptions: number | string | null
  per_buyer_limit: number
  refund_policy: 'NO_RESTORE'
  starts_at: string
  ends_at: string
}>

type AuditContext = Readonly<{
  actorId: string
  requestId: string
  correlationId: string
  w06AuditEventId: string
  now?: Date
}>

const MAX_MINOR = Number.MAX_SAFE_INTEGER
const id = (value: unknown): string => {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256 ||
      value !== value.trim() || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return value
}
const minor = (value: unknown, allowZero = false): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
      value < (allowZero ? 0 : 1) || value > MAX_MINOR) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return value
}
const auditContext = (input: AuditContext) => {
  const now = input.now ?? new Date()
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return {
    actorId: validatePrincipal(input.actorId),
    requestId: id(input.requestId),
    correlationId: id(input.correlationId),
    w06AuditEventId: id(input.w06AuditEventId),
    now,
  }
}
const validateDefinition = (input: CouponDefinitionInput) => {
  if (!input || typeof input !== 'object' || !input.discount || typeof input.discount !== 'object') {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  if (!['CREATOR', 'PLATFORM'].includes(input.issuerType) ||
      !['MEMBERSHIP_PLAN', 'SINGLE_ARTICLE'].includes(input.productType) ||
      !/^[A-Z]{3}$/.test(input.currency) ||
      input.refundPolicy !== 'NO_RESTORE' ||
      (input.productType === 'MEMBERSHIP_PLAN' && !/^plan_[a-f0-9]{64}$/.test(input.scopeRef)) ||
      (input.productType === 'SINGLE_ARTICLE' && !/^aof_[a-f0-9]{64}$/.test(input.scopeRef))) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const issuerId = id(input.issuerId)
  const creatorId = input.creatorId === null ? null : validatePrincipal(input.creatorId)
  if (input.issuerType === 'CREATOR' && (!creatorId || issuerId !== creatorId)) {
    throw new CouponReservationError('PERMISSION_DENIED', 403)
  }
  if (input.issuerType === 'PLATFORM' && creatorId !== null && creatorId.length === 0) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const minimumSubtotalMinor = minor(input.minimumSubtotalMinor, true)
  const perBuyerLimit = minor(input.perBuyerLimit)
  if (perBuyerLimit > 10_000) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const maximumRedemptions = input.maximumRedemptions === null
    ? null
    : minor(input.maximumRedemptions)
  if (typeof input.startsAt !== 'string' || typeof input.endsAt !== 'string') {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  const startsAt = new Date(input.startsAt)
  const endsAt = new Date(input.endsAt)
  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) ||
      endsAt.getTime() <= startsAt.getTime() ||
      startsAt.toISOString() !== input.startsAt || endsAt.toISOString() !== input.endsAt) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  if (!input.eligibleBuyerRules || typeof input.eligibleBuyerRules !== 'object' ||
      Array.isArray(input.eligibleBuyerRules) || Object.keys(input.eligibleBuyerRules).length !== 0) {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  if (input.discount.method === 'FIXED_AMOUNT') {
    minor(input.discount.amountMinor)
  } else if (input.discount.method === 'PERCENT_BPS') {
    if (!Number.isSafeInteger(input.discount.basisPoints) ||
        input.discount.basisPoints < 1 || input.discount.basisPoints > 9_999) {
      throw new CouponReservationError('VALIDATION_FAILED', 400)
    }
  } else {
    throw new CouponReservationError('VALIDATION_FAILED', 400)
  }
  return {
    ...input,
    issuerId,
    creatorId,
    minimumSubtotalMinor,
    maximumRedemptions,
    perBuyerLimit,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    discountValue: input.discount.method === 'FIXED_AMOUNT'
      ? input.discount.amountMinor
      : input.discount.basisPoints,
  }
}

const withTransaction = async <T>(
  db: W07WebhookPostgresPool,
  work: (client: W07WebhookPostgresClient) => Promise<T>,
): Promise<T> => {
  const client = await db.connect()
  let began = false
  try {
    await client.query('BEGIN')
    began = true
    const value = await work(client)
    await client.query('COMMIT')
    began = false
    return value
  } catch (error) {
    if (began) await client.query('ROLLBACK').catch(() => undefined)
    if (error instanceof CouponReservationError || error instanceof SubscriptionRuntimeError) throw error
    throw new CouponReservationError('SERVICE_UNAVAILABLE', 503)
  } finally {
    client.release()
  }
}

const appendOperationReceipt = async (
  client: W07WebhookPostgresClient,
  input: AuditContext & Readonly<{
    couponId: string
    couponVersion: number
    operation: 'CREATED' | 'REVISED' | 'PUBLISHED' | 'SUSPENDED' | 'REVOKED'
    metadata: Readonly<Record<string, unknown>>
  }>,
): Promise<void> => {
  await client.query(
    'INSERT INTO coupon_operation_receipts ' +
    '(event_id, coupon_id, coupon_version, actor_id, operation, request_id, correlation_id, ' +
    'w06_audit_event_id, occurred_at, metadata_json) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)',
    [
      'cop_' + crypto.randomUUID().replaceAll('-', ''),
      input.couponId,
      input.couponVersion,
      input.actorId,
      input.operation,
      input.requestId,
      input.correlationId,
      input.w06AuditEventId,
      (input.now ?? new Date()).toISOString(),
      JSON.stringify(input.metadata),
    ],
  )
}

const toDefinitionResult = (
  definition: CouponDefinitionRow,
  version: CouponVersionRow,
  code: string | null,
  replayed: boolean,
): CouponDefinitionResult => ({
  couponId: definition.coupon_id,
  issuerType: definition.issuer_type,
  issuerId: definition.issuer_id,
  version: version.coupon_version,
  definitionVersion: Number(definition.version),
  status: definition.status,
  productType: version.product_type,
  scopeRef: version.scope_ref,
  currency: version.currency,
  discountMethod: version.discount_method,
  discountValue: version.discount_method === 'FIXED_AMOUNT'
    ? Number(version.fixed_amount_minor)
    : Number(version.percentage_basis_points),
  minimumSubtotalMinor: Number(version.minimum_subtotal_minor),
  maximumRedemptions: version.maximum_redemptions === null ? null : Number(version.maximum_redemptions),
  perBuyerLimit: version.per_buyer_limit,
  startsAt: new Date(version.starts_at).toISOString(),
  endsAt: new Date(version.ends_at).toISOString(),
  refundPolicy: version.refund_policy,
  code,
  codeAvailableOnce: code !== null,
  replayed,
})

const readCurrent = async (
  client: W07WebhookPostgresClient,
  couponId: string,
  lock: boolean,
): Promise<{ definition: CouponDefinitionRow; version: CouponVersionRow } | null> => {
  const result = await client.query<CouponDefinitionRow & CouponVersionRow>(
    'SELECT d.coupon_id, d.issuer_type, d.issuer_id, d.current_version, d.status, d.version, d.code_digest, ' +
    'v.coupon_version, v.creator_id, v.product_type, v.scope_ref, v.currency, v.discount_method, ' +
    'v.fixed_amount_minor, v.percentage_basis_points, v.minimum_subtotal_minor, v.maximum_redemptions, ' +
    'v.per_buyer_limit, v.refund_policy, v.starts_at::text AS starts_at, v.ends_at::text AS ends_at ' +
    'FROM coupon_definitions d JOIN coupon_versions v ON v.coupon_id=d.coupon_id AND v.coupon_version=d.current_version ' +
    'WHERE d.coupon_id=$1' + (lock ? ' FOR UPDATE OF d' : ''),
    [couponId],
  )
  const row = result.rows[0]
  if (!row) return null
  return { definition: row, version: row }
}

export async function getCouponDefinition(
  db: W07WebhookPostgresPool,
  couponIdInput: string,
  ownerIdInput: string,
): Promise<CouponDefinitionResult> {
  const couponId = id(couponIdInput)
  const ownerId = validatePrincipal(ownerIdInput)
  return withTransaction(db, async (client) => {
    const current = await readCurrent(client, couponId, false)
    if (!current) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (current.definition.issuer_type !== 'CREATOR' || current.definition.issuer_id !== ownerId) {
      throw new CouponReservationError('PERMISSION_DENIED', 403)
    }
    return toDefinitionResult(current.definition, current.version, null, false)
  })
}

export async function createCouponDefinition(
  db: W07WebhookPostgresPool,
  couponIdInput: string,
  input: CouponDefinitionInput,
  audit: AuditContext,
  platformCouponAuthorized = false,
): Promise<CouponDefinitionResult> {
  const normalized = validateDefinition(input)
  const receipt = auditContext(audit)
  if (!Number.isFinite(receipt.now.getTime())) throw new CouponReservationError('VALIDATION_FAILED', 400)
  if (normalized.issuerType === 'PLATFORM' && !platformCouponAuthorized) {
    throw new CouponReservationError('PERMISSION_DENIED', 403)
  }
  const couponId = id(couponIdInput)
  if (!/^cpc_[a-f0-9]{32}$/.test(couponId)) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const couponCode = generateCouponCode()
  const codeDigest = await digestCouponCode(couponCode)
  return withTransaction(db, async (client) => {
    const prior = await client.query<{ coupon_id: string; coupon_version: number; operation: string }>(
      'SELECT coupon_id, coupon_version, operation FROM coupon_operation_receipts WHERE w06_audit_event_id=$1 LIMIT 1',
      [receipt.w06AuditEventId],
    )
    if (prior.rows[0]) {
      if (prior.rows[0].coupon_id !== couponId || prior.rows[0].operation !== 'CREATED') {
        throw new CouponReservationError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409)
      }
      const current = await readCurrent(client, prior.rows[0].coupon_id, false)
      if (!current) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
      return toDefinitionResult(current.definition, current.version, null, true)
    }
    await client.query(
      'INSERT INTO coupon_definitions ' +
      '(coupon_id, code_digest, issuer_type, issuer_id, current_version, status, version, created_by, created_at, updated_at) ' +
      "VALUES ($1,$2,$3,$4,1,'DRAFT',1,$5,$6,$6)",
      [couponId, codeDigest, normalized.issuerType, normalized.issuerId, receipt.actorId, receipt.now.toISOString()],
    )
    await client.query(
      'INSERT INTO coupon_versions ' +
      '(coupon_id, coupon_version, creator_id, product_type, scope_ref, currency, discount_method, ' +
      'fixed_amount_minor, percentage_basis_points, minimum_subtotal_minor, maximum_redemptions, ' +
      'per_buyer_limit, eligible_buyer_rules_json, refund_policy, starts_at, ends_at, created_by, created_at) ' +
      'VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17)',
      [
        couponId, normalized.creatorId, normalized.productType, normalized.scopeRef, normalized.currency,
        normalized.discount.method,
        normalized.discount.method === 'FIXED_AMOUNT' ? normalized.discount.amountMinor : null,
        normalized.discount.method === 'PERCENT_BPS' ? normalized.discount.basisPoints : null,
        normalized.minimumSubtotalMinor, normalized.maximumRedemptions, normalized.perBuyerLimit,
        JSON.stringify(normalized.eligibleBuyerRules), normalized.refundPolicy,
        normalized.startsAt, normalized.endsAt, receipt.actorId, receipt.now.toISOString(),
      ],
    )
    await client.query(
      'INSERT INTO coupon_capacity_counters (coupon_id, coupon_version, reserved_count, redeemed_count, updated_at) ' +
      'VALUES ($1,1,0,0,$2)',
      [couponId, receipt.now.toISOString()],
    )
    await appendOperationReceipt(client, {
      ...receipt, couponId, couponVersion: 1, operation: 'CREATED',
      metadata: {
        issuerType: normalized.issuerType, issuerId: normalized.issuerId,
        productType: normalized.productType, scopeRef: normalized.scopeRef,
        currency: normalized.currency, discountMethod: normalized.discount.method,
        discountValue: normalized.discountValue, minimumSubtotalMinor: normalized.minimumSubtotalMinor,
        maximumRedemptions: normalized.maximumRedemptions, perBuyerLimit: normalized.perBuyerLimit,
        startsAt: normalized.startsAt, endsAt: normalized.endsAt, refundPolicy: normalized.refundPolicy,
      },
    })
    const current = await readCurrent(client, couponId, false)
    if (!current) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
    return toDefinitionResult(current.definition, current.version, couponCode, false)
  })
}

async function createNextVersion(
  client: W07WebhookPostgresClient,
  couponId: string,
  definition: CouponDefinitionRow,
  input: CouponDefinitionInput,
  audit: ReturnType<typeof auditContext>,
): Promise<CouponDefinitionResult> {
  const normalized = validateDefinition({ ...input, issuerType: definition.issuer_type, issuerId: definition.issuer_id })
  if (normalized.issuerType === 'CREATOR' && normalized.creatorId !== definition.issuer_id) {
    throw new CouponReservationError('PERMISSION_DENIED', 403)
  }
  const nextVersion = definition.current_version + 1
  await client.query(
    'INSERT INTO coupon_versions ' +
    '(coupon_id, coupon_version, creator_id, product_type, scope_ref, currency, discount_method, ' +
    'fixed_amount_minor, percentage_basis_points, minimum_subtotal_minor, maximum_redemptions, ' +
    'per_buyer_limit, eligible_buyer_rules_json, refund_policy, starts_at, ends_at, created_by, created_at) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18)',
    [
      couponId, nextVersion, normalized.creatorId, normalized.productType, normalized.scopeRef,
      normalized.currency, normalized.discount.method,
      normalized.discount.method === 'FIXED_AMOUNT' ? normalized.discount.amountMinor : null,
      normalized.discount.method === 'PERCENT_BPS' ? normalized.discount.basisPoints : null,
      normalized.minimumSubtotalMinor, normalized.maximumRedemptions, normalized.perBuyerLimit,
      JSON.stringify(normalized.eligibleBuyerRules), normalized.refundPolicy,
      normalized.startsAt, normalized.endsAt, audit.actorId, audit.now.toISOString(),
    ],
  )
  const updated = await client.query<CouponDefinitionRow>(
    'UPDATE coupon_definitions SET current_version=$2, version=version+1, updated_at=$3 ' +
    'WHERE coupon_id=$1 AND current_version=$4 AND version=$5 RETURNING ' +
    'coupon_id, issuer_type, issuer_id, current_version, status, version, code_digest',
    [couponId, nextVersion, audit.now.toISOString(), definition.current_version, definition.version],
  )
  if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
  await client.query(
    'INSERT INTO coupon_capacity_counters (coupon_id, coupon_version, reserved_count, redeemed_count, updated_at) ' +
    'VALUES ($1,$2,0,0,$3)',
    [couponId, nextVersion, audit.now.toISOString()],
  )
  const current = await readCurrent(client, couponId, false)
  if (!current) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
  return toDefinitionResult(current.definition, current.version, null, false)
}

export async function reviseCouponDefinition(
  db: W07WebhookPostgresPool,
  couponIdInput: string,
  expectedVersion: number,
  input: CouponDefinitionInput,
  audit: AuditContext,
): Promise<CouponDefinitionResult> {
  const couponId = id(couponIdInput)
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const receipt = auditContext(audit)
  return withTransaction(db, async (client) => {
    const prior = await client.query<{ coupon_id: string; operation: string }>(
      'SELECT coupon_id, operation FROM coupon_operation_receipts WHERE w06_audit_event_id=$1 LIMIT 1',
      [receipt.w06AuditEventId],
    )
    if (prior.rows[0]) {
      if (prior.rows[0].coupon_id !== couponId || prior.rows[0].operation !== 'REVISED') {
        throw new CouponReservationError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409)
      }
      const replay = await readCurrent(client, couponId, false)
      if (!replay) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
      return toDefinitionResult(replay.definition, replay.version, null, true)
    }
    const current = await readCurrent(client, couponId, true)
    if (!current) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (Number(current.definition.version) !== expectedVersion ||
        ['EXPIRED', 'REVOKED'].includes(current.definition.status)) {
      throw new CouponReservationError('CONFLICT', 409)
    }
    const result = await createNextVersion(client, couponId, current.definition, input, receipt)
    await appendOperationReceipt(client, {
      ...receipt, couponId, couponVersion: result.version, operation: 'REVISED',
      metadata: { couponVersion: result.version, previousVersion: expectedVersion },
    })
    return result
  })
}

async function changeCouponStatus(
  db: W07WebhookPostgresPool,
  couponIdInput: string,
  expectedVersion: number,
  nextStatus: 'PUBLISHED' | 'SUSPENDED' | 'REVOKED',
  operation: 'PUBLISHED' | 'SUSPENDED' | 'REVOKED',
  audit: AuditContext,
): Promise<CouponDefinitionResult> {
  const couponId = id(couponIdInput)
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const receipt = auditContext(audit)
  return withTransaction(db, async (client) => {
    const prior = await client.query<{ coupon_id: string; operation: string }>(
      'SELECT coupon_id, operation FROM coupon_operation_receipts WHERE w06_audit_event_id=$1 LIMIT 1',
      [receipt.w06AuditEventId],
    )
    if (prior.rows[0]) {
      if (prior.rows[0].coupon_id !== couponId || prior.rows[0].operation !== operation) {
        throw new CouponReservationError('IDEMPOTENCY_KEY_REUSE_CONFLICT', 409)
      }
      const replay = await readCurrent(client, couponId, false)
      if (!replay) throw new CouponReservationError('INTEGRITY_VIOLATION', 500)
      return toDefinitionResult(replay.definition, replay.version, null, true)
    }
    const current = await readCurrent(client, couponId, true)
    if (!current) throw new CouponReservationError('RESOURCE_NOT_FOUND', 404)
    if (Number(current.definition.version) !== expectedVersion) throw new CouponReservationError('CONFLICT', 409)
    const allowed = nextStatus === 'PUBLISHED'
      ? ['DRAFT', 'SUSPENDED'].includes(current.definition.status)
      : nextStatus === 'SUSPENDED'
        ? current.definition.status === 'PUBLISHED'
        : ['DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED'].includes(current.definition.status)
    if (!allowed) throw new CouponReservationError('INVALID_STATE', 409)
    const updated = await client.query<CouponDefinitionRow>(
      'UPDATE coupon_definitions SET status=$2, version=version+1, updated_at=$3 ' +
      'WHERE coupon_id=$1 AND version=$4 RETURNING coupon_id, issuer_type, issuer_id, current_version, status, version, code_digest',
      [couponId, nextStatus, receipt.now.toISOString(), Number(current.definition.version)],
    )
    if (updated.rowCount !== 1 || !updated.rows[0]) throw new CouponReservationError('CONFLICT', 409)
    await appendOperationReceipt(client, {
      ...receipt, couponId, couponVersion: current.version.coupon_version, operation,
      metadata: { previousStatus: current.definition.status, status: nextStatus, definitionVersion: Number(updated.rows[0].version) },
    })
    return toDefinitionResult(updated.rows[0], current.version, null, false)
  })
}

export const publishCouponDefinition = (
  db: W07WebhookPostgresPool,
  couponId: string,
  expectedVersion: number,
  audit: AuditContext,
) => changeCouponStatus(db, couponId, expectedVersion, 'PUBLISHED', 'PUBLISHED', audit)

export const suspendCouponDefinition = (
  db: W07WebhookPostgresPool,
  couponId: string,
  expectedVersion: number,
  audit: AuditContext,
) => changeCouponStatus(db, couponId, expectedVersion, 'SUSPENDED', 'SUSPENDED', audit)

export const revokeCouponDefinition = (
  db: W07WebhookPostgresPool,
  couponId: string,
  expectedVersion: number,
  audit: AuditContext,
) => changeCouponStatus(db, couponId, expectedVersion, 'REVOKED', 'REVOKED', audit)

export type CouponDefinitionListItem = Omit<CouponDefinitionResult, 'code' | 'codeAvailableOnce' | 'replayed'> & Readonly<{ codeAvailableOnce: false }>
export type CouponDefinitionListResult = Readonly<{ items: readonly CouponDefinitionListItem[]; nextCursor: string | null }>
const encodeCouponCursor = (couponId: string): string => btoa(couponId).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '')
const decodeCouponCursor = (value: string): string => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new CouponReservationError('VALIDATION_FAILED', 400)
  try {
    const normalized = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4)
    const decoded = atob(normalized)
    if (!/^cpc_[a-f0-9]{32}$/.test(decoded)) throw new Error('invalid cursor')
    return decoded
  } catch { throw new CouponReservationError('VALIDATION_FAILED', 400) }
}

/** Owner-scoped keyset listing. Secret code digests and raw codes never leave W07. */
export async function listCreatorCouponDefinitions(
  db: W07WebhookPostgresPool, ownerIdInput: string, limitInput: number, cursorInput?: string | null,
): Promise<CouponDefinitionListResult> {
  const ownerId = validatePrincipal(ownerIdInput)
  if (!Number.isSafeInteger(limitInput) || limitInput < 1 || limitInput > 50) throw new CouponReservationError('VALIDATION_FAILED', 400)
  const cursorId = cursorInput ? decodeCouponCursor(cursorInput) : null
  return withTransaction(db, async (client) => {
    const result = await client.query<CouponDefinitionRow & CouponVersionRow>(
      'SELECT d.coupon_id, d.issuer_type, d.issuer_id, d.current_version, d.status, d.version, d.code_digest, ' +
      'v.coupon_version, v.creator_id, v.product_type, v.scope_ref, v.currency, v.discount_method, ' +
      'v.fixed_amount_minor, v.percentage_basis_points, v.minimum_subtotal_minor, v.maximum_redemptions, ' +
      'v.per_buyer_limit, v.refund_policy, v.starts_at::text AS starts_at, v.ends_at::text AS ends_at ' +
      'FROM coupon_definitions d JOIN coupon_versions v ON v.coupon_id=d.coupon_id AND v.coupon_version=d.current_version ' +
      'WHERE d.issuer_type=$1 AND d.issuer_id=$2 AND ($3::text IS NULL OR d.coupon_id < $3) ' +
      'ORDER BY d.coupon_id DESC LIMIT $4',
      ['CREATOR', ownerId, cursorId, limitInput + 1],
    )
    const hasMore = result.rows.length > limitInput
    const rows = result.rows.slice(0, limitInput)
    const items = rows.map((row) => {
      const item = toDefinitionResult(row, row, null, false)
      const { code: _code, replayed: _replayed, ...safe } = item
      return { ...safe, codeAvailableOnce: false as const }
    })
    return { items, nextCursor: hasMore && rows.length ? encodeCouponCursor(rows[rows.length - 1]!.coupon_id) : null }
  })
}
