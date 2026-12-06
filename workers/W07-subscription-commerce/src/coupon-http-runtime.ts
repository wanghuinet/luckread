import {
  createCouponDefinition,
  getCouponDefinition,
  listCreatorCouponDefinitions,
  publishCouponDefinition,
  reviseCouponDefinition,
  revokeCouponDefinition,
  suspendCouponDefinition,
  type CouponDefinitionInput,
} from './coupon-management-postgres.js'
import type { W07MembershipDatabaseRuntimeEnv } from './neon/membership-database-runtime.js'
import { getW07MembershipPostgresPool } from './neon/membership-database-runtime.js'
import { SubscriptionRuntimeError, validatePrincipal } from './subscription-runtime.js'

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

const readBody = async (request: Request): Promise<Record<string, unknown>> => {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > 16_384) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const text = await request.text()
  if (new TextEncoder().encode(text).byteLength > 16_384) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  let value: unknown
  try { value = JSON.parse(text) as unknown } catch {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  return value as Record<string, unknown>
}

const exactKeys = (value: Record<string, unknown>, expected: readonly string[]): boolean => {
  const keys = Object.keys(value).sort()
  const allowed = [...expected].sort()
  return keys.length === allowed.length && keys.every((key, index) => key === allowed[index])
}

const auditContext = (request: Request, actorId: string, w06AuditEventId: unknown) => {
  const eventId = typeof w06AuditEventId === 'string' ? w06AuditEventId.trim() : ''
  if (!/^evt_coupon_[a-z0-9_-]{1,160}$/.test(eventId)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  return {
    actorId,
    requestId: request.headers.get('X-LuckRead-Request-Id')?.trim() ||
      ('req_' + crypto.randomUUID().replaceAll('-', '')),
    correlationId: request.headers.get('X-LuckRead-Correlation-Id')?.trim() ||
      ('corr_' + crypto.randomUUID().replaceAll('-', '')),
    w06AuditEventId: eventId,
  }
}

const creatorDefinition = (
  value: unknown,
  creatorId: string,
): CouponDefinitionInput => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
  }
  const definition = value as Record<string, unknown>
  if (definition.issuerType !== 'CREATOR' ||
      definition.issuerId !== creatorId ||
      definition.creatorId !== creatorId) {
    throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
  }
  return definition as unknown as CouponDefinitionInput
}

export async function handleCouponManagementRequest(
  request: Request,
  principal: string,
  env: W07MembershipDatabaseRuntimeEnv,
): Promise<Response | null> {
  const url = new URL(request.url)
  const pathname = url.pathname
  if (pathname !== '/commerce/coupons' && !pathname.startsWith('/commerce/coupons/')) return null
  if (request.headers.get('X-LuckRead-Caller') !== 'W01') {
    throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
  }
  const actorId = validatePrincipal(principal)
  const layer = request.headers.get('X-LuckRead-Principal-Layer')?.trim() ?? ''
  if (!/^L[3-8]$/.test(layer)) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)
  const creatorId = request.headers.get('X-LuckRead-Verified-Creator-Id')?.trim() ?? ''
  if (!creatorId) throw new SubscriptionRuntimeError('PERMISSION_DENIED', 403)

  const requestId = request.headers.get('X-LuckRead-Request-Id')?.trim() ||
    ('req_' + crypto.randomUUID().replaceAll('-', ''))

  if (pathname === '/commerce/coupons' && request.method === 'GET') {
    const rawLimit = url.searchParams.get('limit') ?? '20'
    if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(rawLimit)) throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
    const cursor = url.searchParams.get('cursor')
    if ([...url.searchParams.keys()].some((key) => key !== 'limit' && key !== 'cursor')) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
    }
    const pool = getW07MembershipPostgresPool(env)
    const result = await listCreatorCouponDefinitions(pool, creatorId, Number(rawLimit), cursor)
    return json({ data: result, requestId })
  }

  if (pathname === '/commerce/coupons' && request.method === 'POST') {
    const body = await readBody(request)
    if (!exactKeys(body, ['couponId', 'definition', 'w06AuditEventId'])) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
    }
    const definition = creatorDefinition(body.definition, creatorId)
    const audit = auditContext(request, actorId, body.w06AuditEventId)
    const pool = getW07MembershipPostgresPool(env)
    const result = await createCouponDefinition(
      pool,
      typeof body.couponId === 'string' ? body.couponId : '',
      definition,
      audit,
      false,
    )
    return json({ data: result, requestId }, result.replayed ? 200 : 201)
  }

  const match = pathname.match(/^\/commerce\/coupons\/(cpc_[a-f0-9]{32})(?:\/(publish|suspend|revoke))?$/)
  if (!match) throw new SubscriptionRuntimeError('RESOURCE_NOT_FOUND', 404)
  const couponId = match[1] ?? ''
  const action = match[2] ?? 'revise'

  if (!match[2] && request.method === 'GET') {
    const pool = getW07MembershipPostgresPool(env)
    const result = await getCouponDefinition(pool, couponId, creatorId)
    return json({ data: result, requestId })
  }

  if (action === 'revise' && request.method === 'PATCH') {
    const body = await readBody(request)
    if (!exactKeys(body, ['expectedVersion', 'definition', 'w06AuditEventId']) ||
        !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
    }
    const definition = creatorDefinition(body.definition, creatorId)
    const audit = auditContext(request, actorId, body.w06AuditEventId)
    const pool = getW07MembershipPostgresPool(env)
    const result = await reviseCouponDefinition(pool, couponId, body.expectedVersion as number, definition, audit)
    return json({ data: result, requestId })
  }

  if (action !== 'revise' && request.method === 'POST') {
    const body = await readBody(request)
    if (!exactKeys(body, ['expectedVersion', 'w06AuditEventId']) ||
        !Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1) {
      throw new SubscriptionRuntimeError('VALIDATION_FAILED', 400)
    }
    const audit = auditContext(request, actorId, body.w06AuditEventId)
    const expectedVersion = body.expectedVersion as number
    const pool = getW07MembershipPostgresPool(env)
    const result = action === 'publish'
      ? await publishCouponDefinition(pool, couponId, expectedVersion, audit)
      : action === 'suspend'
        ? await suspendCouponDefinition(pool, couponId, expectedVersion, audit)
        : await revokeCouponDefinition(pool, couponId, expectedVersion, audit)
    return json({ data: result, requestId })
  }

  throw new SubscriptionRuntimeError('VALIDATION_FAILED', 405)
}
