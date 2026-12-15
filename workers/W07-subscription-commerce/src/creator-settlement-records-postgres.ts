import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

export type CreatorSettlementStatementInput = Readonly<{
  statementId: string
  statementVersion: number
  licenseId: string
  periodStart: string
  periodEnd: string
  reportingPeriod: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'CUSTOM'
  reportRefs: readonly string[]
  calculationRefs: readonly string[]
  allocationRefs: readonly string[]
  currency: string
  grossAmountMinor: string
  royaltyAmountMinor: string
  commissionAmountMinor: string
  serviceFeeAmountMinor: string
  taxReference: Readonly<Record<string, unknown>> | null
  adjustmentAmountMinor: string
  netAmountMinor: string
  componentsSnapshot: readonly Readonly<Record<string, unknown>>[]
  agreementVersion: string
  licenseVersion: string
  pricingVersion: string
  calculationVersion: string
  calculatedAt: string
}>
export type CreatorSettlementStatementCommand = CreatorSettlementStatementInput & Readonly<{ idempotencyKey: string }>
export type CreatorSettlementReconciliationInput = Readonly<{
  reconciliationId: string
  statementId: string
  statementVersion: number
  allocationRefs: readonly string[]
  ledgerTransactionRefs: readonly string[]
  result: 'MATCHED' | 'VARIANCE' | 'REVIEW_REQUIRED' | 'BLOCKED'
  variances: readonly Readonly<Record<string, unknown>>[]
  expectedAmountMinor: string
  observedAmountMinor: string
  currency: string
  algorithmVersion: string
  reconciledAt: string
}>
export type CreatorSettlementReconciliationCommand = CreatorSettlementReconciliationInput & Readonly<{ idempotencyKey: string }>
export type CreatorSettlementRecordResult = Readonly<{
  id: string
  state: 'RECORDED'
  replayed: boolean
}>
export class CreatorSettlementRecordError extends Error {
  constructor(readonly code: 'VALIDATION_FAILED' | 'IDEMPOTENCY_CONFLICT' | 'STATEMENT_NOT_FOUND' | 'PERSISTENCE_FAILED', readonly status: number) {
    super(code)
  }
}
type Row = Record<string, unknown>
const clean = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
const minor = (value: unknown): value is string =>
  typeof value === 'string' && /^-?(?:0|[1-9][0-9]*)$/.test(value) && value.length <= 39
const refs = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length <= 10000 && value.every(item => clean(item, 512))
const uniqueRefs = (value: readonly string[]): boolean => new Set(value).size === value.length
const sameRefs = (left: readonly string[], right: readonly string[]): boolean => {
  const rightSet = new Set(right)
  return left.length === right.length && new Set(left).size === left.length && rightSet.size === right.length && left.every(value => rightSet.has(value))
}
const iso = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && value.length <= 64
function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const record = value as Record<string, unknown>
  return '{' + Object.keys(record).sort().map(key => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}'
}
async function sha256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}
function validStatement(command: CreatorSettlementStatementCommand): boolean {
  const x = command
  return clean(x.statementId,128) && Number.isSafeInteger(x.statementVersion) && x.statementVersion > 0 &&
    clean(x.licenseId,255) && iso(x.periodStart) && iso(x.periodEnd) && Date.parse(x.periodEnd)>Date.parse(x.periodStart) &&
    ['DAILY','WEEKLY','MONTHLY','QUARTERLY','ANNUAL','CUSTOM'].includes(x.reportingPeriod) &&
    refs(x.reportRefs) && uniqueRefs(x.reportRefs) && refs(x.calculationRefs) && uniqueRefs(x.calculationRefs) &&
    refs(x.allocationRefs) && x.allocationRefs.length > 0 && uniqueRefs(x.allocationRefs) &&
    /^[A-Z]{3}$/.test(x.currency) && minor(x.grossAmountMinor) && minor(x.royaltyAmountMinor) &&
    minor(x.commissionAmountMinor) && minor(x.serviceFeeAmountMinor) && minor(x.adjustmentAmountMinor) &&
    minor(x.netAmountMinor) && (x.taxReference===null || (typeof x.taxReference==='object' && !Array.isArray(x.taxReference))) &&
    Array.isArray(x.componentsSnapshot) && x.componentsSnapshot.length<=10000 &&
    x.componentsSnapshot.every(v=>v!==null && typeof v==='object' && !Array.isArray(v)) &&
    clean(x.agreementVersion,128) && clean(x.licenseVersion,128) && clean(x.pricingVersion,128) &&
    clean(x.calculationVersion,128) && iso(x.calculatedAt) && clean(x.idempotencyKey,160)
}
function validReconciliation(command: CreatorSettlementReconciliationCommand): boolean {
  const x=command
  return clean(x.reconciliationId,128) && clean(x.statementId,128) &&
    Number.isSafeInteger(x.statementVersion) && x.statementVersion>0 &&
    refs(x.allocationRefs) && uniqueRefs(x.allocationRefs) && refs(x.ledgerTransactionRefs) && uniqueRefs(x.ledgerTransactionRefs) &&
    ['MATCHED','VARIANCE','REVIEW_REQUIRED','BLOCKED'].includes(x.result) &&
    Array.isArray(x.variances) && x.variances.length<=10000 &&
    x.variances.every(v=>v!==null && typeof v==='object' && !Array.isArray(v)) &&
    minor(x.expectedAmountMinor) && minor(x.observedAmountMinor) && /^[A-Z]{3}$/.test(x.currency) &&
    clean(x.algorithmVersion,128) && clean(x.idempotencyKey,160) && iso(x.reconciledAt) &&
    (x.result!=='MATCHED' || (x.allocationRefs.length>0 && x.ledgerTransactionRefs.length>0 && x.variances.length===0 && x.expectedAmountMinor===x.observedAmountMinor))
}
export async function recordCreatorSettlementStatementPostgres(
  pool: W07WebhookPostgresPool, command: CreatorSettlementStatementCommand,
): Promise<CreatorSettlementRecordResult> {
  if(!validStatement(command)) throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)
  const requestHash=await sha256(canonical(command))
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const allocationResult = await client.query<Row>(
      `SELECT allocation_id,settlement_calculation_id,basis_snapshot->>'licenseId' AS license_id,
              reporting_period,currency,agreement_version,license_version,pricing_version,calculation_version
       FROM creator_revenue_allocations
       WHERE allocation_id = ANY($1::text[])
       ORDER BY allocation_id
       FOR SHARE`,
      [command.allocationRefs],
    )
    if (allocationResult.rows.length !== command.allocationRefs.length) {
      throw new CreatorSettlementRecordError('VALIDATION_FAILED', 400)
    }
    const allocationRows = allocationResult.rows
    const referencedCalculations = [...new Set(allocationRows.map(row => String(row.settlement_calculation_id)))]
    if (!sameRefs(referencedCalculations, command.calculationRefs) ||
        allocationRows.some(row =>
          row.license_id !== command.licenseId ||
          row.reporting_period !== command.reportingPeriod ||
          row.currency !== command.currency ||
          row.agreement_version !== command.agreementVersion ||
          row.license_version !== command.licenseVersion ||
          row.pricing_version !== command.pricingVersion ||
          row.calculation_version !== command.calculationVersion
        )) {
      throw new CreatorSettlementRecordError('VALIDATION_FAILED', 400)
    }
    const inserted=await client.query<Row>(
      `INSERT INTO creator_settlement_statements
       (statement_id,statement_version,license_id,period_start,period_end,reporting_period,report_refs,calculation_refs,allocation_refs,
        currency,gross_amount_minor,royalty_amount_minor,commission_amount_minor,service_fee_amount_minor,tax_reference,
        adjustment_amount_minor,net_amount_minor,components_snapshot,agreement_version,license_version,pricing_version,
        calculation_version,idempotency_key,request_hash,calculated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10,$11::numeric,$12::numeric,$13::numeric,$14::numeric,
        $15::jsonb,$16::numeric,$17::numeric,$18::jsonb,$19,$20,$21,$22,$23,$24,$25)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING statement_id`,
      [command.statementId,command.statementVersion,command.licenseId,command.periodStart,command.periodEnd,command.reportingPeriod,
       JSON.stringify(command.reportRefs),JSON.stringify(command.calculationRefs),JSON.stringify(command.allocationRefs),command.currency,
       command.grossAmountMinor,command.royaltyAmountMinor,command.commissionAmountMinor,command.serviceFeeAmountMinor,
       command.taxReference===null?null:JSON.stringify(command.taxReference),command.adjustmentAmountMinor,command.netAmountMinor,
       JSON.stringify(command.componentsSnapshot),command.agreementVersion,command.licenseVersion,command.pricingVersion,
       command.calculationVersion,command.idempotencyKey,requestHash,command.calculatedAt],
    )
    if(inserted.rows.length>0){await client.query('COMMIT');return {id:command.statementId,state:'RECORDED',replayed:false}}
    const prior=await client.query<Row>(
      'SELECT statement_id,statement_version,request_hash FROM creator_settlement_statements WHERE idempotency_key=$1 FOR UPDATE',
      [command.idempotencyKey],
    )
    const row=prior.rows[0]
    if(!row || row.statement_id!==command.statementId || Number(row.statement_version)!==command.statementVersion || row.request_hash!==requestHash)
      throw new CreatorSettlementRecordError('IDEMPOTENCY_CONFLICT',409)
    await client.query('COMMIT')
    return {id:command.statementId,state:'RECORDED',replayed:true}
  } catch(error) {
    try{await client.query('ROLLBACK')}catch{}
    if(error instanceof CreatorSettlementRecordError)throw error
    throw new CreatorSettlementRecordError('PERSISTENCE_FAILED',500)
  } finally {client.release()}
}
export async function recordCreatorSettlementReconciliationPostgres(
  pool: W07WebhookPostgresPool, command: CreatorSettlementReconciliationCommand,
): Promise<CreatorSettlementRecordResult> {
  if(!validReconciliation(command)) throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)
  const requestHash=await sha256(canonical(command))
  const client=await pool.connect()
  try {
    await client.query('BEGIN')
    const statementResult=await client.query<Row>(
      'SELECT currency,net_amount_minor,allocation_refs FROM creator_settlement_statements WHERE statement_id=$1 AND statement_version=$2 FOR SHARE',
      [command.statementId,command.statementVersion],
    )
    const statementRow=statementResult.rows[0]
    if(!statementRow) throw new CreatorSettlementRecordError('STATEMENT_NOT_FOUND',404)
    const statementAllocationRefs = Array.isArray(statementRow.allocation_refs)
      ? statementRow.allocation_refs.map(String)
      : typeof statementRow.allocation_refs === 'string'
        ? (JSON.parse(statementRow.allocation_refs) as unknown[]).map(String)
        : []
    if(statementRow.currency!==command.currency || String(statementRow.net_amount_minor)!==command.expectedAmountMinor ||
       !sameRefs(statementAllocationRefs, command.allocationRefs))
      throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)

    const allocationResult = await client.query<Row>(
      'SELECT allocation_id,source_type,source_id,currency FROM creator_revenue_allocations ' +
      'WHERE allocation_id = ANY($1::text[]) ORDER BY allocation_id FOR SHARE',
      [command.allocationRefs],
    )
    if (allocationResult.rows.length !== command.allocationRefs.length) {
      throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)
    }
    const allocationSourceKeys = new Set(allocationResult.rows.map(row =>
      String(row.source_type) + '\\u0000' + String(row.source_id) + '\\u0000' + String(row.currency)))
    if (allocationResult.rows.some(row => row.currency !== command.currency)) {
      throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)
    }
    if (command.ledgerTransactionRefs.length > 0) {
      const ledgerResult = await client.query<Row>(
        'SELECT t.transaction_id,t.status,e.source_type,e.source_id,e.currency ' +
        'FROM ledger_transactions t INNER JOIN ledger_entries e ON e.transaction_id=t.transaction_id ' +
        'WHERE t.transaction_id = ANY($1::text[]) ORDER BY t.transaction_id,e.sequence_no FOR SHARE OF t',
        [command.ledgerTransactionRefs],
      )
      const ledgerTransactionIds = new Set(ledgerResult.rows.map(row => String(row.transaction_id)))
      const ledgerSourceKeys = new Set(ledgerResult.rows.map(row =>
        String(row.source_type) + '\\u0000' + String(row.source_id) + '\\u0000' + String(row.currency)))
      if (ledgerTransactionIds.size !== command.ledgerTransactionRefs.length ||
          command.ledgerTransactionRefs.some(id => !ledgerTransactionIds.has(id)) ||
          ledgerResult.rows.some(row => row.status !== 'POSTED' || row.currency !== command.currency ||
            !allocationSourceKeys.has(String(row.source_type) + '\\u0000' + String(row.source_id) + '\\u0000' + String(row.currency))) ||
          (command.result === 'MATCHED' && [...allocationSourceKeys].some(key => !ledgerSourceKeys.has(key)))) {
        throw new CreatorSettlementRecordError('VALIDATION_FAILED',400)
      }
    }
    const inserted=await client.query<Row>(
      `INSERT INTO creator_settlement_reconciliations
       (reconciliation_id,statement_id,statement_version,allocation_refs,ledger_transaction_refs,result,variances,
        expected_amount_minor,observed_amount_minor,currency,algorithm_version,idempotency_key,request_hash,reconciled_at)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$8::numeric,$9::numeric,$10,$11,$12,$13,$14)
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING reconciliation_id`,
      [command.reconciliationId,command.statementId,command.statementVersion,JSON.stringify(command.allocationRefs),
       JSON.stringify(command.ledgerTransactionRefs),command.result,JSON.stringify(command.variances),
       command.expectedAmountMinor,command.observedAmountMinor,command.currency,command.algorithmVersion,
       command.idempotencyKey,requestHash,command.reconciledAt],
    )
    if(inserted.rows.length>0){await client.query('COMMIT');return {id:command.reconciliationId,state:'RECORDED',replayed:false}}
    const prior=await client.query<Row>(
      'SELECT reconciliation_id,request_hash FROM creator_settlement_reconciliations WHERE idempotency_key=$1 FOR UPDATE',
      [command.idempotencyKey],
    )
    const row=prior.rows[0]
    if(!row || row.reconciliation_id!==command.reconciliationId || row.request_hash!==requestHash)
      throw new CreatorSettlementRecordError('IDEMPOTENCY_CONFLICT',409)
    await client.query('COMMIT')
    return {id:command.reconciliationId,state:'RECORDED',replayed:true}
  } catch(error) {
    try{await client.query('ROLLBACK')}catch{}
    if(error instanceof CreatorSettlementRecordError)throw error
    if((error as {code?:string})?.code==='23503') throw new CreatorSettlementRecordError('STATEMENT_NOT_FOUND',404)
    throw new CreatorSettlementRecordError('PERSISTENCE_FAILED',500)
  } finally {client.release()}
}
