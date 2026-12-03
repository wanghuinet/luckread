import { createEntitlementGrant, GrantStoreError, type CreateGrantInput } from './entitlement-grant-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

type W06Binding = { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }
export class AdminComplimentaryGrantError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'PERMISSION_DENIED' | 'CONFLICT' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
    this.name = 'AdminComplimentaryGrantError'
  }
}
type Input = Readonly<{
  pool: W07WebhookPostgresPool
  w06?: W06Binding
  actorId: string
  actorLayer: 'L7' | 'L8'
  beneficiaryId: string
  creatorId: string
  entitlementKey: string
  expiresAt: string
  reason: string
  idempotencyKey: string
  correlationId: string
  requestId: string
  now: string
}>
const validText = (v: unknown, max = 256): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v)
const digest = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify(value)))), b => b.toString(16).padStart(2, '0')).join('')

export async function createAdminComplimentaryGrant(input: Input) {
  if (!input.w06) throw new AdminComplimentaryGrantError('SERVICE_UNAVAILABLE', 503)
  if (!['L7', 'L8'].includes(input.actorLayer)) throw new AdminComplimentaryGrantError('PERMISSION_DENIED', 403)
  if (!validText(input.actorId) || !validText(input.beneficiaryId) || !validText(input.creatorId) ||
      !validText(input.entitlementKey, 160) || !/^[a-z][a-z0-9._-]{0,159}$/.test(input.entitlementKey) ||
      !validText(input.reason, 1000) || !validText(input.idempotencyKey, 128) ||
      !validText(input.correlationId) || !validText(input.requestId) ||
      !Number.isFinite(Date.parse(input.now)) || !Number.isFinite(Date.parse(input.expiresAt)) ||
      Date.parse(input.expiresAt) <= Date.parse(input.now)) {
    throw new AdminComplimentaryGrantError('VALIDATION_FAILED', 400)
  }
  // The idempotency identity is actor + key only. W06 compares the complete
  // immutable request body, so reusing this key with changed facts conflicts.
  const identity = { actorId: input.actorId, idempotencyKey: input.idempotencyKey }
  const key = (await digest(identity)).slice(0, 48)
  const grantId = 'grt_admin_complimentary_' + key
  const sourceId = 'admin_complimentary_' + key
  const eventId = 'evt_admin_complimentary_' + key
  const expiresAt = new Date(input.expiresAt).toISOString()
  const auditBody = {
    eventId, grantId, beneficiaryId: input.beneficiaryId, creatorId: input.creatorId, sourceId,
    entitlementKey: input.entitlementKey, resourceScopeType: 'CREATOR', resourceScopeId: input.creatorId,
    expiresAt, reason: input.reason, idempotencyKey: input.idempotencyKey,
  }
  let audit: Response
  try {
    audit = await input.w06.fetch(new Request('https://luckread-w06.internal/internal/audit-events/admin-complimentary-grant-requested', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': input.idempotencyKey,
        'X-LuckRead-Caller': 'W07',
        'X-LuckRead-Transport-Version': '1.0',
        'X-LuckRead-Principal-User-Id': input.actorId,
        'X-LuckRead-Principal-Layer': input.actorLayer,
        'X-LuckRead-Correlation-Id': input.correlationId,
        'X-LuckRead-Request-Id': input.requestId,
      },
      body: JSON.stringify(auditBody),
    }))
  } catch {
    throw new AdminComplimentaryGrantError('SERVICE_UNAVAILABLE', 503)
  }
  const auditResult: unknown = await audit.json().catch(() => null)
  if (audit.status === 409) throw new AdminComplimentaryGrantError('CONFLICT', 409)
  if (audit.status === 400) throw new AdminComplimentaryGrantError('VALIDATION_FAILED', 400)
  if (!audit.ok || !auditResult || typeof auditResult !== 'object' ||
      (auditResult as Record<string, unknown>).eventId !== eventId ||
      typeof (auditResult as Record<string, unknown>).occurredAt !== 'string' ||
      typeof (auditResult as Record<string, unknown>).correlationId !== 'string' ||
      !Number.isFinite(Date.parse((auditResult as Record<string, unknown>).occurredAt as string))) {
    throw new AdminComplimentaryGrantError('SERVICE_UNAVAILABLE', 503)
  }
  const effectiveAt = new Date((auditResult as Record<string, unknown>).occurredAt as string).toISOString()
  const effectiveCorrelationId = (auditResult as Record<string, unknown>).correlationId as string
  if (Date.parse(expiresAt) <= Date.parse(effectiveAt)) throw new AdminComplimentaryGrantError('VALIDATION_FAILED', 400)
  const grant: CreateGrantInput = {
    grantId, subjectId: input.beneficiaryId, beneficiaryId: input.beneficiaryId,
    ownerType: 'CREATOR', ownerId: input.creatorId, sourceType: 'ADMIN_COMPLIMENTARY', sourceId,
    planId: null, offerId: null, sourceVersion: null, entitlementKey: input.entitlementKey,
    resourceScopeType: 'CREATOR', resourceScopeId: input.creatorId,
    effectiveAt, expiresAt, status: 'ACTIVE', grantReason: input.reason, revokeReason: null,
    idempotencyKey: 'admin-complimentary:' + key, correlationId: effectiveCorrelationId,
    grantedByActorId: input.actorId, w06AuditEventId: eventId,
  }
  try {
    return await createEntitlementGrant(input.pool, grant, effectiveAt)
  } catch (error) {
    // The durable W06 intent remains. A retry with the same idempotency key
    // confirms that exact event before retrying the same deterministic Grant.
    if (error instanceof GrantStoreError) {
      if (error.code === 'CONFLICT') throw new AdminComplimentaryGrantError('CONFLICT', 409)
      if (error.code === 'VALIDATION_FAILED') throw new AdminComplimentaryGrantError('VALIDATION_FAILED', 400)
    }
    throw new AdminComplimentaryGrantError('SERVICE_UNAVAILABLE', 503)
  }
}
