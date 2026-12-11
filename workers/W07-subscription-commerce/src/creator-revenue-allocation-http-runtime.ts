import {
  CreatorRevenueAllocationError,
  recordCreatorRevenueAllocationPostgres,
  type CreatorRevenueAllocationCommand,
} from './creator-revenue-allocation-postgres.js'
import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import type { RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

const PATH = '/internal/creator-revenue-allocations'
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
}>

class HttpError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'PERMISSION_DENIED' | 'PRECONDITION_REQUIRED' | 'SERVICE_UNAVAILABLE', readonly status: number) {
    super(code)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

async function readBoundedJson(request: Request): Promise<unknown> {
  const declaredLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > 65_536) {
    throw new HttpError('VALIDATION_FAILED', 400)
  }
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
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  } catch {
    throw new HttpError('VALIDATION_FAILED', 400)
  }
}

/**
 * W01-service-binding-only write endpoint for an already-calculated PAY-007
 * snapshot. It does not calculate rates, create ledger facts or initiate payout.
 * The feature flag is off unless explicitly enabled in a later approved rollout.
 */
export async function handleCreatorRevenueAllocationRequest(
  request: Request,
  dependencies: Dependencies,
): Promise<Response | null> {
  if (new URL(request.url).pathname !== PATH) return null
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })

  try {
    if (!dependencies.enabled) throw new HttpError('SERVICE_UNAVAILABLE', 503)
    dependencies.assertTransport(request)
    if (request.headers.has('Authorization') || request.headers.has('Cookie')) {
      throw new HttpError('PERMISSION_DENIED', 403)
    }
    const contentType = request.headers.get('content-type') ?? ''
    if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
      throw new HttpError('VALIDATION_FAILED', 400)
    }
    const rawIdempotencyKey = request.headers.get('Idempotency-Key') ?? ''
    const idempotencyKey = rawIdempotencyKey.trim()
    if (rawIdempotencyKey !== idempotencyKey || !/^[A-Za-z0-9:_-]{1,160}$/.test(idempotencyKey)) {
      throw new HttpError('PRECONDITION_REQUIRED', 428)
    }
    const input = await readBoundedJson(request)
    if (!isRecord(input)) throw new HttpError('VALIDATION_FAILED', 400)
    const allowed = new Set(['allocationId', 'sourceType', 'sourceId', 'sourceReference', 'snapshot'])
    if (Object.keys(input).length !== allowed.size || Object.keys(input).some((key) => !allowed.has(key)) ||
        typeof input.allocationId !== 'string' ||
        typeof input.sourceId !== 'string' ||
        typeof input.sourceReference !== 'string' ||
        typeof input.sourceType !== 'string' ||
        !SOURCE_TYPES.includes(input.sourceType as typeof SOURCE_TYPES[number]) ||
        !isRecord(input.snapshot)) {
      throw new HttpError('VALIDATION_FAILED', 400)
    }
    await dependencies.applyRateLimit()
    const command: CreatorRevenueAllocationCommand = {
      allocationId: input.allocationId,
      sourceType: input.sourceType as CreatorRevenueAllocationCommand['sourceType'],
      sourceId: input.sourceId,
      sourceReference: input.sourceReference,
      idempotencyKey,
      snapshot: input.snapshot as unknown as RevenueAllocationSnapshot,
    }
    const result = await (dependencies.record ?? recordCreatorRevenueAllocationPostgres)(
      dependencies.getPool(),
      command,
    )
    return json({ data: result, requestId: crypto.randomUUID() }, result.replayed ? 200 : 201)
  } catch (error) {
    if (error instanceof HttpError) {
      const message = error.code === 'PERMISSION_DENIED' ? 'permission denied' :
        error.code === 'PRECONDITION_REQUIRED' ? 'precondition required' :
        error.code === 'SERVICE_UNAVAILABLE' ? 'service unavailable' : 'validation failed'
      return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
    }
    if (error instanceof CreatorRevenueAllocationError) {
      const message = error.code === 'IDEMPOTENCY_CONFLICT' ? 'creator revenue allocation conflicts with an existing immutable record' :
        error.code === 'PERSISTENCE_FAILED' ? 'creator revenue allocation service unavailable' : 'validation failed'
      return json({ error: { code: error.code, message, details: {} }, requestId: crypto.randomUUID() }, error.status)
    }
    throw error
  }
}
