import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'
import { validateRevenueAllocationSnapshot, type RevenueAllocationSnapshot } from './revenue-allocation-snapshot.js'

export type CreatorRevenueAllocationCommand = Readonly<{
  allocationId: string
  sourceType: 'ORDER' | 'PAYMENT' | 'USAGE' | 'SALES' | 'CAMPAIGN' | 'DISTRIBUTION' | 'ROYALTY_REPORT' | 'REVENUE_SHARE_REPORT'
  sourceId: string
  sourceReference: string
  idempotencyKey: string
  snapshot: RevenueAllocationSnapshot
}>
export type CreatorRevenueAllocationResult = Readonly<{
  allocationId: string
  settlementCalculationId: string
  state: 'RECORDED'
  replayed: boolean
  beneficiaryLineCount: number
  retainedLineCount: number
}>
export class CreatorRevenueAllocationError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'IDEMPOTENCY_CONFLICT' | 'PERSISTENCE_FAILED', readonly status: number) {
    super(code)
  }
}
type Row = Record<string, unknown>
const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)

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

/**
 * Persists an already-calculated and validated PAY-007 snapshot.
 * It deliberately does not derive rates, calculate tax/FX, post ledger entries,
 * approve earnings, or initiate payout/settlement.
 */
export async function recordCreatorRevenueAllocationPostgres(
  pool: W07WebhookPostgresPool,
  command: CreatorRevenueAllocationCommand,
): Promise<CreatorRevenueAllocationResult> {
  if (!clean(command.allocationId, 128) || !clean(command.sourceId, 255) ||
      !clean(command.sourceReference, 512) ||
      !/^[A-Za-z0-9:_-]{1,160}$/.test(command.idempotencyKey) ||
      !['ORDER','PAYMENT','USAGE','SALES','CAMPAIGN','DISTRIBUTION','ROYALTY_REPORT','REVENUE_SHARE_REPORT'].includes(command.sourceType) ||
      command.snapshot?.basisSnapshot?.sourceReference !== command.sourceReference ||
      command.snapshot?.basisSnapshot?.basis !== command.sourceType ||
      command.sourceReference !== command.sourceType.toLowerCase() + ':' + command.sourceId) {
    throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)
  }
  const validation = validateRevenueAllocationSnapshot(command.snapshot)
  if (!validation.valid) throw new CreatorRevenueAllocationError('VALIDATION_FAILED', 400)

  const requestHash = await sha256(canonical({
    allocationId: command.allocationId,
    sourceType: command.sourceType,
    sourceId: command.sourceId,
    sourceReference: command.sourceReference,
    snapshot: command.snapshot,
  }))
  const snapshot = command.snapshot
  const beneficiaryLines = snapshot.allocations
  const retainedLines = snapshot.retainedAmounts
  const client = await pool.connect()
  let open = false
  try {
    await client.query('BEGIN')
    open = true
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
       command.idempotencyKey,requestHash,snapshot.allocationVersion,snapshot.calculationVersion,snapshot.agreementVersion,
       snapshot.licenseVersion,snapshot.pricingVersion,snapshot.royaltyRuleVersion,snapshot.commissionRuleVersion,
       snapshot.reportingPeriod,JSON.stringify(snapshot.basisSnapshot),JSON.stringify(snapshot.rateSnapshot),
       JSON.stringify(snapshot.participantsSnapshot),snapshot.calculatedAt,snapshot.currency,snapshot.payableBaseMinor,
       JSON.stringify(snapshot)],
    )
    if (inserted.rows.length === 0) {
      const existing = await client.query<Row>(
        'SELECT allocation_id,settlement_calculation_id,request_hash,state FROM creator_revenue_allocations WHERE idempotency_key=$1 FOR UPDATE',
        [command.idempotencyKey],
      )
      const row = existing.rows[0]
      if (!row || row.allocation_id !== command.allocationId ||
          row.settlement_calculation_id !== snapshot.settlementCalculationId ||
          row.request_hash !== requestHash || row.state !== 'RECORDED') {
        throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
      }
      await client.query('COMMIT')
      open = false
      return { allocationId: command.allocationId, settlementCalculationId: snapshot.settlementCalculationId,
        state: 'RECORDED', replayed: true, beneficiaryLineCount: beneficiaryLines.length, retainedLineCount: retainedLines.length }
    }

    for (const line of beneficiaryLines) {
      await client.query(
        `INSERT INTO creator_revenue_allocation_lines
          (allocation_line_id,allocation_id,line_type,beneficiary_id,rule_id,basis,amount_minor,currency,reason,source_reference,created_at)
         VALUES ($1,$2,'BENEFICIARY',$3,$4,$5,$6::numeric,$7,$8,$9,now())`,
        [line.allocationId,command.allocationId,line.beneficiaryId,line.ruleId ?? null,line.basis ?? null,
         line.amountMinor,line.currency,line.reason,line.sourceReference],
      )
    }
    for (let index=0; index<retainedLines.length; index++) {
      const line = retainedLines[index]!
      await client.query(
        `INSERT INTO creator_revenue_allocation_lines
          (allocation_line_id,allocation_id,line_type,beneficiary_id,rule_id,basis,amount_minor,currency,reason,source_reference,created_at)
         VALUES ($1,$2,'RETAINED',NULL,NULL,NULL,$3::numeric,$4,$5,$6,now())`,
        [command.allocationId + ':retained:' + String(index + 1),command.allocationId,
         line.amountMinor,line.currency,line.reason,line.sourceReference],
      )
    }
    await client.query('COMMIT')
    open = false
    return { allocationId: command.allocationId, settlementCalculationId: snapshot.settlementCalculationId,
      state: 'RECORDED', replayed: false, beneficiaryLineCount: beneficiaryLines.length, retainedLineCount: retainedLines.length }
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK') } catch { /* preserve original error */ } }
    if (error instanceof CreatorRevenueAllocationError) throw error
    const code = (error as { code?: unknown } | null)?.code
    if (code === '23505') {
      throw new CreatorRevenueAllocationError('IDEMPOTENCY_CONFLICT', 409)
    }
    throw new CreatorRevenueAllocationError('PERSISTENCE_FAILED', 503)
  } finally {
    client.release()
  }
}
