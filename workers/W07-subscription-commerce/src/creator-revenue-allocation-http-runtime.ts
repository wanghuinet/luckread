import {
  CreatorRevenueAllocationError,
  recordCreatorRevenueAllocationPostgres,
  revokeCreatorRevenueAllocationPostgres,
  rebuildCreatorRevenueAllocationPostgres,
  type CreatorRevenueAllocationCommand,
  type CreatorRevenueAllocationLifecycleCommand,
  type CreatorRevenueAllocationRebuildCommand,
} from './creator-revenue-allocation-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'
import { getCreatorAllocationStatementForBeneficiaryPostgres } from './creator-revenue-settlement-reconciliation-postgres.js'

const BASE_PATH = '/internal/creator-revenue-allocations'
const SOURCE_TYPES = [
  'ORDER', 'PAYMENT', 'USAGE', 'SALES', 'CAMPAIGN', 'DISTRIBUTION',
  'ROYALTY_REPORT', 'REVENUE_SHARE_REPORT',
] as const

type Dependencies = Readonly<{
  enabled: boolean
  assertTransport: (request: Request) => void
  applyRateLimit: () => Promise<void>
  getPool: () => W07WebhookPostgresPool
  record?: typeof recordCreatorRevenueAllocationPostgres
  revoke?: typeof revokeCreatorRevenueAllocationPostgres
  rebuild?: typeof rebuildCreatorRevenueAllocationPostgres
  requirePrincipal?: (request: Request) => string
  requireCreatorLayer?: (request: Request) => void
  requireVerifiedCreatorId?: (request: Request) => string
  getStatement?: typeof getCreatorAllocationStatementForBeneficiaryPostgres
}>

class HttpError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'PERMISSION_DENIED' | 'PRECONDITION_REQUIRED' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key))
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 65_536) throw new HttpError('VALIDATION_FAILED', 400)
  if (!request.body) throw new HttpError('VALIDATION_FAILED', 400)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > 65_536) {
        await reader.cancel()
        throw new HttpError('VALIDATION_FAILED', 400)
      }
      chunks.push(part.value)
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError('VALIDATION_FAILED', 400)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  catch { throw new HttpError('VALIDATION_FAILED', 400) }
}

/**
 * W01-Service-Binding-only PAY-007 runtime. All writes accept already-calculated
 * snapshots or lifecycle reasons; no rates, tax, FX, ledger or payout are computed.
 * The feature flag is off unless explicitly enabled in an approved rollout.
 */
export async function handleCreatorRevenueAllocationRequest(
  request: Request,
  dependencies: Dependencies,
): Promise<Response | null> {
  const pathname = new URL(request.url).pathname
  const revokeMatch = /^\/internal\/creator-revenue-allocations\/([^/]+)\/revoke$/.exec(pathname)
  const rebuildMatch = /^\/internal\/creator-revenue-allocations\/([^/]+)\/rebuild$/.exec(pathname)
  const isCreate = pathname === BASE_PATH
  const statementMatch = /^\/internal\/creator-revenue-allocations\/([^/]+)\/statement$/.exec(pathname)
  const isStatementRead = statementMatch !== null && request.method === 'GET'
  if (!isCreate && !revokeMatch && !rebuildMatch && !statementMatch) return null
  if (isStatementRead) {
    try {
      if (!dependencies.enabled) throw new HttpError('SERVICE_UNAVAILABLE', 503)
      dependencies.assertTransport(request)
      if (request.headers.has('Authorization') || request.headers.has('Cookie')) throw new HttpError('PERMISSION_DENIED', 403)
      if (!dependencies.requirePrincipal || !dependencies.requireCreatorLayer || !dependencies.requireVerifiedCreatorId) throw new HttpError('SERVICE_UNAVAILABLE', 503)
      dependencies.requirePrincipal(request)
      dependencies.requireCreatorLayer(request)
      const creatorId = dependencies.requireVerifiedCreatorId(request)
      let allocationId: string
      try { allocationId = decodeURIComponent(statementMatch![1]!) } catch { throw new HttpError('VALIDATION_FAILED', 400) }
      if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(allocationId)) throw new HttpError('VALIDATION_FAILED', 400)
      await dependencies.applyRateLimit()
      const result = await (dependencies.getStatement ?? getCreatorAllocationStatementForBeneficiaryPostgres)(dependencies.getPool(), allocationId, creatorId)
      if (result.outcome === 'NOT_FOUND') return json({ error: { code: 'RESOURCE_NOT_FOUND', message: 'Creator allocation statement not found', details: {} }, requestId: crypto.randomUUID() }, 404)
      return json({ data: result.statement, requestId: crypto.randomUUID() })
    } catch (error) {
      if (error instanceof HttpError) {
        const message = error.code === 'PERMISSION_DENIED' ? 'permission denied' : 'service unavailable'
        return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
      }
      const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : 503
      return json({ error: { code: status === 403 ? 'PERMISSION_DENIED' : 'SERVICE_UNAVAILABLE', message: status === 403 ? 'permission denied' : 'creator allocation statement unavailable', details: {} }, requestId: crypto.randomUUID() }, Number.isInteger(status) && status >= 400 && status <= 599 ? status : 503)
    }
  }
  if (statementMatch && request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } })
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })

  try {
    if (!dependencies.enabled) throw new HttpError('SERVICE_UNAVAILABLE', 503)
    dependencies.assertTransport(request)
    if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
      throw new HttpError('PERMISSION_DENIED', 403)
    }
    const contentType = request.headers.get('content-type') ?? ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) throw new HttpError('VALIDATION_FAILED', 400)
    const rawIdempotencyKey = request.headers.get('Idempotency-Key') ?? ''
    const idempotencyKey = rawIdempotencyKey.trim()
    if (rawIdempotencyKey !== idempotencyKey || !/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) {
      throw new HttpError('PRECONDITION_REQUIRED', 428)
    }
    const input = await readBoundedJson(request)
    if (!isRecord(input)) throw new HttpError('VALIDATION_FAILED', 400)
    if (isCreate) {
      if (!hasExactKeys(input, ['allocationId','sourceType','sourceId','sourceReference','snapshot']) ||
          typeof input.allocationId !== 'string' || typeof input.sourceId !== 'string' ||
          typeof input.sourceReference !== 'string' || typeof input.sourceType !== 'string' ||
          !SOURCE_TYPES.includes(input.sourceType as typeof SOURCE_TYPES[number]) || !isRecord(input.snapshot)) {
        throw new HttpError('VALIDATION_FAILED', 400)
      }
      await dependencies.applyRateLimit()
      const pool = dependencies.getPool()
      const command: CreatorRevenueAllocationCommand = {
        allocationId: input.allocationId, sourceType: input.sourceType as CreatorRevenueAllocationCommand['sourceType'],
        sourceId: input.sourceId, sourceReference: input.sourceReference, idempotencyKey,
        snapshot: input.snapshot as unknown as RevenueAllocationSnapshot,
      }
      const result = await (dependencies.record ?? recordCreatorRevenueAllocationPostgres)(pool, command)
      return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
    }

    let allocationId: string
    try { allocationId = decodeURIComponent((revokeMatch ?? rebuildMatch)![1]!) }
    catch { throw new HttpError('VALIDATION_FAILED', 400) }
    if (!allocationId || allocationId.length > 128 || /[\u0000-\u001f\u007f]/.test(allocationId)) {
      throw new HttpError('VALIDATION_FAILED', 400)
    }

    if (revokeMatch) {
      if (!hasExactKeys(input, ['reason']) || typeof input.reason !== 'string') {
        throw new HttpError('VALIDATION_FAILED', 400)
      }
      await dependencies.applyRateLimit()
      const pool = dependencies.getPool()
      const command: CreatorRevenueAllocationLifecycleCommand = { allocationId, reason: input.reason, idempotencyKey }
      const result = await (dependencies.revoke ?? revokeCreatorRevenueAllocationPostgres)(pool, command)
      return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
    }

    if (!hasExactKeys(input, ['reason','newAllocation']) || typeof input.reason !== 'string' ||
        !isRecord(input.newAllocation) ||
        !hasExactKeys(input.newAllocation, ['allocationId','sourceType','sourceId','sourceReference','snapshot']) ||
        typeof input.newAllocation.allocationId !== 'string' ||
        typeof input.newAllocation.sourceType !== 'string' ||
        !SOURCE_TYPES.includes(input.newAllocation.sourceType as typeof SOURCE_TYPES[number]) ||
        typeof input.newAllocation.sourceId !== 'string' ||
        typeof input.newAllocation.sourceReference !== 'string' ||
        !isRecord(input.newAllocation.snapshot)) {
      throw new HttpError('VALIDATION_FAILED', 400)
    }
    await dependencies.applyRateLimit()
    const pool = dependencies.getPool()
    const command: CreatorRevenueAllocationRebuildCommand = {
      allocationId, reason: input.reason, idempotencyKey,
      newAllocation: {
        allocationId: input.newAllocation.allocationId,
        sourceType: input.newAllocation.sourceType as CreatorRevenueAllocationCommand['sourceType'],
        sourceId: input.newAllocation.sourceId,
        sourceReference: input.newAllocation.sourceReference,
        snapshot: input.newAllocation.snapshot as unknown as RevenueAllocationSnapshot,
      },
    }
    const result = await (dependencies.rebuild ?? rebuildCreatorRevenueAllocationPostgres)(pool, command)
    return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
  } catch (error) {
    if (error instanceof HttpError) {
      const message = error.code === 'PERMISSION_DENIED' ? 'permission denied' :
        error.code === 'PRECONDITION_REQUIRED' ? 'precondition required' :
        error.code === 'SERVICE_UNAVAILABLE' ? 'service unavailable' : 'validation failed'
      return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
    }
    if (error instanceof CreatorRevenueAllocationError) {
      const messages: Record<CreatorRevenueAllocationError['code'], string> = {
        VALIDATION_FAILED: 'validation failed',
        IDEMPOTENCY_CONFLICT: 'creator revenue allocation idempotency conflict',
        PERSISTENCE_FAILED: 'creator revenue allocation service unavailable',
        ALLOCATION_NOT_FOUND: 'creator revenue allocation not found',
        ALLOCATION_ALREADY_LIFECYCLED: 'creator revenue allocation already has a terminal lifecycle event',
        SOURCE_MISMATCH: 'replacement allocation must retain the original source identity',
        SOURCE_ALREADY_ALLOCATED: 'creator revenue source already has an allocation',
      }
      return json({ error: { code: error.code, message: messages[error.code], details: {} },
        requestId: crypto.randomUUID() }, error.status)
    }
    throw error
  }
}
