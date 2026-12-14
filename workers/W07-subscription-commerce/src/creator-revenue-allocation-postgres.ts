import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { validateRevenueAllocationSnapshot, type RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

export type CreatorRevenueAllocationSourceType =
  | 'ORDER' | 'PAYMENT' | 'USAGE' | 'SALES' | 'CAMPAIGN' | 'DISTRIBUTION'
  | 'ROYALTY_REPORT' | 'REVENUE_SHARE_REPORT'
export type CreatorRevenueAllocationInput = Readonly<{
  allocationId: string
  sourceType: CreatorRevenueAllocationSourceType
  sourceId: string
  sourceReference: string
  snapshot: RevenueAllocationSnapshot
}>
export type CreatorRevenueAllocationCommand = CreatorRevenueAllocationInput & Readonly<{ idempotencyKey: string }>
export type CreatorRevenueAllocationResult = Readonly<{
  allocationId: string
  settlementCalculationId: string
  state: 'RECORDED'
  replayed: boolean
  beneficiaryLineCount: number
  retainedLineCount: number
}>
export type CreatorRevenueAllocationLifecycleCommand = Readonly<{
  allocationId: string
  reason: string
  idempotencyKey: string
}>
export type CreatorRevenueAllocationRebuildCommand = Readonly<{
  allocationId: string
  reason: string
  idempotencyKey: string
  newAllocation: CreatorRevenueAllocationInput
}>
export type CreatorRevenueAllocationLifecycleResult = Readonly<{
  allocationId: string
  relatedAllocationId: string | null
  state: 'REVOKED' | 'REBUILT'
  replayed: boolean
}>
export type CreatorRevenueAllocationLifecycleState = Readonly<{
  allocationId: string
  relatedAllocationId: string | null
  state: 'ACTIVE' | 'REVOKED' | 'SUPERSEDED'
}>
export class CreatorRevenueAllocationError extends Error {
  constructor(
    readonly code: 'VALIDATION_FAILED' | 'IDEMPOTENCY_CONFLICT' | 'PERSISTENCE_FAILED' |
      'ALLOCATION_NOT_FOUND' | 'ALLOCATION_ALREADY_LIFECYCLED' | 'SOURCE_MISMATCH' | 'SOURCE_ALREADY_ALLOCATED',
    readonly status: number,
  ) { super(code) }
}
type Row = Record<string, unknown>
type Client = Awaited<ReturnType<W07WebhookPostgresPool['connect']>>
const SOURCE_TYPES: readonly CreatorRevenueAllocationSourceType[] = [
  'ORDER','PAYMENT','USAGE','SALES','CAMPAIGN','DISTRIBUTION','ROYALTY_REPORT','REVENUE_SHARE_REPORT',
]
const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
const validIdempotencyKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9:_-]{1,160}$/.test(value)

function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const record = value as Record<string, unknown>
  return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}'
}
async function sha256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function lockAllocationSource(client: Client, sourceType: CreatorRevenueAllocationSourceType, sourceId: string): Promise<void> {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    ['creator-revenue-allocation:' + sourceType + ':' + sourceId],
  )
}

async function validateCommand(command: CreatorRevenueAllocationCommand): Promise<{
  requestHash: string
  snapshot: RevenueAllocationSnapshot
  beneficiaryLines: RevenueAllocationSnapshot['allocations']
  retainedLines: RevenueAllocationSnapshot['retainedAmounts']
}> {
  if (!clean(command.allocationId, 128) || !clean(command.sourceId, 255) ||
      !clean(command.sourceReference, 512) || !validIdempotencyKey(command.idempotencyKey) ||
      !SOURCE_TYPES.includes(command.sourceType) ||
      command.snapshot?.basisSnapshot?.sourceReference !== command.sourceReference ||
      command.snapshot?.basisSnapshot?.basis !== command.sourceType ||
      command.sourceReference !== command.sourceType.toLowerCase() + ':' + command.sourceId) {
    throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  }
  const validation = validateRevenueAllocationSnapshot(command.snapshot)
  if (!validation.valid) throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  const requestHash = await sha256(canonical({
    allocationId: command.allocationId, sourceType: command.sourceType, sourceId: command.sourceId,
    sourceReference: command.sourceReference, snapshot: command.snapshot,
  }))
  return {
    requestHash, snapshot: command.snapshot,
    beneficiaryLines: command.snapshot.allocations, retainedLines: command.snapshot.retainedAmounts,
  }
}

async function persistAllocationWithClient(
  client: Client,
  command: CreatorRevenueAllocationCommand,
  options: Readonly<{ replacementOfAllocationId?: string }> = {},
): Promise<CreatorRevenueAllocationResult> {
  const validated = await validateCommand(command)
  const snapshot = validated.snapshot
  await lockAllocationSource(client, command.sourceType, command.sourceId)
  const inserted = await client.query<Row>(
    `INSERT INTO creator_revenue_allocations
      (allocation_id,settlement_calculation_id,source_type,source_id,source_reference,idempotency_key,request_hash,
       allocation_version,calculation_version,agreement_version,license_version,pricing_version,royalty_rule_version,
       commission_rule_version,reporting_period,basis_snapshot,rate_snapshot,participants_snapshot,calculated_at,
       currency,payable_base_minor,snapshot_json,state,created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17::jsonb,$18::jsonb,$19,$20,$21::numeric,$22::jsonb,'RECORDED',now())
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING allocation_id`,
    [command.allocationId,snapshot.settlementCalculationId,command.sourceType,command.sourceId,command.sourceReference,
     command.idempotencyKey,validated.requestHash,snapshot.allocationVersion,snapshot.calculationVersion,snapshot.agreementVersion,
     snapshot.licenseVersion,snapshot.pricingVersion,snapshot.royaltyRuleVersion,snapshot.commissionRuleVersion,
     snapshot.reportingPeriod,JSON.stringify(snapshot.basisSnapshot),JSON.stringify(snapshot.rateSnapshot),
     JSON.stringify(snapshot.participantsSnapshot),snapshot.calculatedAt,snapshot.currency,snapshot.payableBaseMinor,
     JSON.stringify(snapshot)],
  )
  if (inserted.rows.length > 0) {
    // Serialize writes for one source identity; idempotency keys alone do not
    // prevent two callers from creating different allocations for the same sale.
    const priorSources = await client.query<Row>(
      'SELECT a.allocation_id,e.event_type FROM creator_revenue_allocations a ' +
        'LEFT JOIN creator_revenue_allocation_events e ON e.allocation_id=a.allocation_id ' +
        'WHERE a.source_type=$1 AND a.source_id=$2 AND a.allocation_id<>$3 FOR UPDATE OF a',
      [command.sourceType, command.sourceId, command.allocationId],
    )
    if (options.replacementOfAllocationId) {
      const replacementSource = priorSources.rows.find(
        row => row.allocation_id === options.replacementOfAllocationId,
      )
      const activeSources = priorSources.rows.filter(row => row.event_type == null)
      const invalidHistory = priorSources.rows.some(
        row => row.event_type != null && row.event_type !== 'REBUILT',
      )
      if (!replacementSource || activeSources.length !== 1 ||
          activeSources[0]?.allocation_id !== options.replacementOfAllocationId || invalidHistory) {
        throw new CreatorRevenueAllocationError('SOURCE_ALREADY_ALLOCATED', 409)
      }
    } else if (priorSources.rows.length > 0) {
      throw new CreatorRevenueAllocationError('SOURCE_ALREADY_ALLOCATED', 409)
    }
  }
  if (inserted.rows.length === 0) {
    const existing = await client.query<Row>(
      'SELECT allocation_id,settlement_calculation_id,request_hash,state FROM creator_revenue_allocations WHERE idempotency_key=$1 FOR UPDATE',
      [command.idempotencyKey],
    )
    const row = existing.rows[0]
    if (!row || row.allocation_id !== command.allocationId ||
        row.settlement_calculation_id !== snapshot.settlementCalculationId ||
        row.request_hash !== validated.requestHash || row.state !== 'RECORDED') {
      throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
    }
    return { allocationId: command.allocationId, settlementCalculationId: snapshot.settlementCalculationId,
      state: 'RECORDED', replayed: true, beneficiaryLineCount: validated.beneficiaryLines.length,
      retainedLineCount: validated.retainedLines.length }
  }
  for (const line of validated.beneficiaryLines) {
    await client.query(
      `INSERT INTO creator_revenue_allocation_lines
        (allocation_line_id,allocation_id,line_type,beneficiary_id,rule_id,basis,amount_minor,currency,reason,source_reference,created_at)
       VALUES ($1,$2,'BENEFICIARY',$3,$4,$5,$6::numeric,$7,$8,$9,now())`,
      [line.allocationId,command.allocationId,line.beneficiaryId,line.ruleId ?? null,line.basis ?? null,
       line.amountMinor,line.currency,line.reason,line.sourceReference],
    )
  }
  for (let index=0; index<validated.retainedLines.length; index++) {
    const line = validated.retainedLines[index]!
    await client.query(
      `INSERT INTO creator_revenue_allocation_lines
        (allocation_line_id,allocation_id,line_type,beneficiary_id,rule_id,basis,amount_minor,currency,reason,source_reference,created_at)
       VALUES ($1,$2,'RETAINED',NULL,NULL,NULL,$3::numeric,$4,$5,$6,now())`,
      [command.allocationId + ':retained:' + String(index + 1),command.allocationId,
       line.amountMinor,line.currency,line.reason,line.sourceReference],
    )
  }
  return { allocationId: command.allocationId, settlementCalculationId: snapshot.settlementCalculationId,
    state: 'RECORDED', replayed: false, beneficiaryLineCount: validated.beneficiaryLines.length,
    retainedLineCount: validated.retainedLines.length }
}

async function withTransaction<T>(pool: W07WebhookPostgresPool, operation: (client: Client) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
    const result = await operation(client)
    await client.query('COMMIT')
    open = false
    return result
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof CreatorRevenueAllocationError) throw error
    const code = (error as { code?: unknown; constraint?: unknown } | null)?.code
    const constraint = (error as { constraint?: unknown } | null)?.constraint
    if (code === '23505' && constraint === 'creator_revenue_allocation_events_allocation_id_key') {
      throw new CreatorRevenueAllocationError('ALLOCATION_ALREADY_LIFECYCLED', 409)
    }
    if (code === '23505') throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
    if (code === '23503') throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
    throw new CreatorRevenueAllocationError('PERSISTENCE_FAILED', 503)
  } finally {
    client.release()
  }
}

/** Records an immutable, pre-calculated allocation snapshot. */
export async function recordCreatorRevenueAllocationPostgres(
  pool: W07WebhookPostgresPool,
  command: CreatorRevenueAllocationCommand,
): Promise<CreatorRevenueAllocationResult> {
  await validateCommand(command)
  return withTransaction(pool, (client) => persistAllocationWithClient(client, command))
}

/** Appends a source-level REVOKED event; the original allocation and lines remain immutable. */
export async function revokeCreatorRevenueAllocationPostgres(
  pool: W07WebhookPostgresPool,
  command: CreatorRevenueAllocationLifecycleCommand,
): Promise<CreatorRevenueAllocationLifecycleResult> {
  if (!clean(command.allocationId, 128) || !clean(command.reason, 512) || !validIdempotencyKey(command.idempotencyKey)) {
    throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  }
  const requestHash = await sha256(canonical({ allocationId: command.allocationId, eventType: 'REVOKED', reason: command.reason }))
  return withTransaction(pool, async (client) => {
    const prior = await client.query<Row>(
      'SELECT event_id,allocation_id,related_allocation_id,event_type,request_hash FROM creator_revenue_allocation_events WHERE idempotency_key=$1 FOR UPDATE',
      [command.idempotencyKey],
    )
    if (prior.rows.length) {
      const row = prior.rows[0]!
      if (row.allocation_id !== command.allocationId || row.event_type !== 'REVOKED' || row.request_hash !== requestHash) {
        throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
      }
      return { allocationId: command.allocationId, relatedAllocationId: null, state: 'REVOKED', replayed: true }
    }
    const sourceIdentity = await client.query<Row>(
      'SELECT source_type,source_id FROM creator_revenue_allocations WHERE allocation_id=$1',
      [command.allocationId],
    )
    const identity = sourceIdentity.rows[0]
    if (!identity) throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
    await lockAllocationSource(client, String(identity.source_type) as CreatorRevenueAllocationSourceType, String(identity.source_id))
    const header = await client.query<Row>(
      'SELECT source_type,source_id,source_reference FROM creator_revenue_allocations WHERE allocation_id=$1 FOR UPDATE',
      [command.allocationId],
    )
    const source = header.rows[0]
    if (!source) throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
    const lifecycle = await client.query<Row>(
      'SELECT event_id FROM creator_revenue_allocation_events WHERE allocation_id=$1 FOR UPDATE',
      [command.allocationId],
    )
    if (lifecycle.rows.length) {
      const concurrentReplay = await client.query<Row>(
        'SELECT event_id,allocation_id,related_allocation_id,event_type,request_hash FROM creator_revenue_allocation_events WHERE idempotency_key=$1 FOR UPDATE',
        [command.idempotencyKey],
      )
      const row = concurrentReplay.rows[0]
      if (row?.allocation_id === command.allocationId && row.event_type === 'REVOKED' && row.request_hash === requestHash) {
        return { allocationId: command.allocationId, relatedAllocationId: null, state: 'REVOKED', replayed: true }
      }
      throw new CreatorRevenueAllocationError('ALLOCATION_ALREADY_LIFECYCLED', 409)
    }
    await client.query(
      `INSERT INTO creator_revenue_allocation_events
        (event_id,allocation_id,related_allocation_id,event_type,source_type,source_id,source_reference,reason,idempotency_key,request_hash,created_at)
       VALUES ($1,$2,NULL,'REVOKED',$3,$4,$5,$6,$7,$8,now())`,
      [crypto.randomUUID(),command.allocationId,source.source_type,source.source_id,source.source_reference,
       command.reason,command.idempotencyKey,requestHash],
    )
    return { allocationId: command.allocationId, relatedAllocationId: null, state: 'REVOKED', replayed: false }
  })
}

/**
 * Atomically records a replacement allocation and a REBUILT event linking it to
 * the immutable source allocation. The original snapshot is never updated/deleted.
 */
export async function rebuildCreatorRevenueAllocationPostgres(
  pool: W07WebhookPostgresPool,
  command: CreatorRevenueAllocationRebuildCommand,
): Promise<CreatorRevenueAllocationLifecycleResult> {
  if (!clean(command.allocationId, 128) || !clean(command.reason, 512) ||
      !validIdempotencyKey(command.idempotencyKey) ||
      !clean(command.newAllocation?.allocationId, 128) ||
      command.newAllocation.allocationId === command.allocationId) {
    throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  }
  const requestHash = await sha256(canonical({
    allocationId: command.allocationId, eventType: 'REBUILT', reason: command.reason,
    newAllocation: command.newAllocation,
  }))
  const derivedAllocationKey = 'rebuild:' + await sha256(command.idempotencyKey + ':allocation')
  const replacementCommand: CreatorRevenueAllocationCommand = {
    ...command.newAllocation, idempotencyKey: derivedAllocationKey,
  }
  await validateCommand(replacementCommand)
  return withTransaction(pool, async (client) => {
    const prior = await client.query<Row>(
      'SELECT event_id,allocation_id,related_allocation_id,event_type,request_hash FROM creator_revenue_allocation_events WHERE idempotency_key=$1 FOR UPDATE',
      [command.idempotencyKey],
    )
    if (prior.rows.length) {
      const row = prior.rows[0]!
      if (row.allocation_id !== command.allocationId || row.event_type !== 'REBUILT' ||
          row.related_allocation_id !== command.newAllocation.allocationId || row.request_hash !== requestHash) {
        throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
      }
      return { allocationId: command.allocationId, relatedAllocationId: command.newAllocation.allocationId,
        state: 'REBUILT', replayed: true }
    }
    const sourceIdentity = await client.query<Row>(
      'SELECT source_type,source_id FROM creator_revenue_allocations WHERE allocation_id=$1',
      [command.allocationId],
    )
    const identity = sourceIdentity.rows[0]
    if (!identity) throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
    await lockAllocationSource(client, String(identity.source_type) as CreatorRevenueAllocationSourceType, String(identity.source_id))
    const header = await client.query<Row>(
      'SELECT source_type,source_id,source_reference FROM creator_revenue_allocations WHERE allocation_id=$1 FOR UPDATE',
      [command.allocationId],
    )
    const source = header.rows[0]
    if (!source) throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
    if (source.source_type !== command.newAllocation.sourceType ||
        source.source_id !== command.newAllocation.sourceId ||
        source.source_reference !== command.newAllocation.sourceReference) {
      throw new CreatorRevenueAllocationError('SOURCE_MISMATCH', 409)
    }
    const lifecycle = await client.query<Row>(
      'SELECT event_id FROM creator_revenue_allocation_events WHERE allocation_id=$1 FOR UPDATE',
      [command.allocationId],
    )
    if (lifecycle.rows.length) {
      const concurrentReplay = await client.query<Row>(
        'SELECT event_id,allocation_id,related_allocation_id,event_type,request_hash FROM creator_revenue_allocation_events WHERE idempotency_key=$1 FOR UPDATE',
        [command.idempotencyKey],
      )
      const row = concurrentReplay.rows[0]
      if (row?.allocation_id === command.allocationId && row.event_type === 'REBUILT' &&
          row.related_allocation_id === command.newAllocation.allocationId && row.request_hash === requestHash) {
        return { allocationId: command.allocationId, relatedAllocationId: command.newAllocation.allocationId,
          state: 'REBUILT', replayed: true }
      }
      throw new CreatorRevenueAllocationError('ALLOCATION_ALREADY_LIFECYCLED', 409)
    }
    await persistAllocationWithClient(client, replacementCommand, { replacementOfAllocationId: command.allocationId })
    await client.query(
      `INSERT INTO creator_revenue_allocation_events
        (event_id,allocation_id,related_allocation_id,event_type,source_type,source_id,source_reference,reason,idempotency_key,request_hash,created_at)
       VALUES ($1,$2,$3,'REBUILT',$4,$5,$6,$7,$8,$9,now())`,
      [crypto.randomUUID(),command.allocationId,command.newAllocation.allocationId,source.source_type,source.source_id,
       source.source_reference,command.reason,command.idempotencyKey,requestHash],
    )
    return { allocationId: command.allocationId, relatedAllocationId: command.newAllocation.allocationId,
      state: 'REBUILT', replayed: false }
  })
}

/** Returns lifecycle status without mutating the immutable allocation snapshot. */
export async function getCreatorRevenueAllocationLifecyclePostgres(
  pool: W07WebhookPostgresPool,
  allocationId: string,
): Promise<CreatorRevenueAllocationLifecycleState> {
  if (!clean(allocationId, 128)) throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  const header = await pool.query<Row>(
    'SELECT allocation_id FROM creator_revenue_allocations WHERE allocation_id=$1',
    [allocationId],
  )
  if (!header.rows.length) throw new CreatorRevenueAllocationError('ALLOCATION_NOT_FOUND', 404)
  const events = await pool.query<Row>(
    'SELECT event_type,related_allocation_id FROM creator_revenue_allocation_events WHERE allocation_id=$1',
    [allocationId],
  )
  const event = events.rows[0]
  if (!event) return { allocationId, relatedAllocationId: null, state: 'ACTIVE' }
  if (event.event_type === 'REBUILT') {
    return { allocationId, relatedAllocationId: String(event.related_allocation_id), state: 'SUPERSEDED' }
  }
  return { allocationId, relatedAllocationId: null, state: 'REVOKED' }
}
