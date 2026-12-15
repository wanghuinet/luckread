import type { W07WebhookPostgresPool } from './payment-webhook-database-postgres.js'

type Row = Record<string, unknown>
type Client = Awaited<ReturnType<W07WebhookPostgresPool['connect']>>

export type CreatorAllocationStatementLine = Readonly<{
  allocationLineId: string
  lineType: 'BENEFICIARY' | 'RETAINED'
  beneficiaryId: string | null
  ruleId: string | null
  basis: string | null
  amountMinor: string
  currency: string
  reason: string
  sourceReference: string
}>

export type CreatorAllocationLedgerAssociation = Readonly<{
  beneficiaryId: string
  accountId: string | null
  accountStatus: string | null
  currency: string
  allocationAmountMinor: string
  ledgerNetAmountMinor: string
  ledgerTransactionIds: readonly string[]
  status: 'MATCHED' | 'MISSING_ACCOUNT' | 'NOT_POSTED' | 'AMOUNT_MISMATCH'
}>

export type CreatorAllocationStatement = Readonly<{
  statementId: string
  allocationId: string
  settlementCalculationId: string
  sourceType: string
  sourceId: string
  sourceReference: string
  reportingPeriod: string
  currency: string
  calculatedAt: string
  agreementVersion: string
  licenseVersion: string
  pricingVersion: string
  royaltyRuleVersion: string
  commissionRuleVersion: string
  payableBaseMinor: string
  beneficiaryTotalMinor: string
  retainedTotalMinor: string
  lines: readonly CreatorAllocationStatementLine[]
  ledgerAssociations: readonly CreatorAllocationLedgerAssociation[]
  allocationLifecycle: 'ACTIVE' | 'REVOKED' | 'SUPERSEDED'
  relatedAllocationId: string | null
  reconciliationStatus: 'MATCHED' | 'RECONCILIATION_REQUIRED' | 'NOT_APPLICABLE'
  financialStatus: 'NOT_SETTLED'
}>

export type CreatorAllocationStatementResult =
  | Readonly<{ outcome: 'FOUND'; statement: CreatorAllocationStatement }>
  | Readonly<{ outcome: 'NOT_FOUND'; allocationId: string }>

const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 &&
  value.trim() === value && !/[\x00-\x1f\x7f]/.test(value)

/**
 * Builds a stable commercial allocation statement from immutable PAY-007 facts.
 * Ledger matching is read-only and keyed by the allocation's exact source identity
 * and the existing CREATOR_PAYABLE account identity. It never posts or settles funds.
 */
export async function getCreatorAllocationStatementPostgres(
  pool: W07WebhookPostgresPool,
  allocationId: string,
): Promise<CreatorAllocationStatementResult> {
  if (!validId(allocationId)) throw new TypeError('CREATOR_ALLOCATION_STATEMENT_ID_INVALID')
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const headerResult = await client.query<Row>(
      'SELECT allocation_id,settlement_calculation_id,source_type,source_id,source_reference,reporting_period,' +
      'currency,calculated_at,agreement_version,license_version,pricing_version,royalty_rule_version,' +
      'commission_rule_version,payable_base_minor::text AS payable_base_minor ' +
      'FROM creator_revenue_allocations WHERE allocation_id=$1',
      [allocationId],
    )
    const header = headerResult.rows[0]
    if (!header) {
      await client.query('COMMIT')
      return { outcome: 'NOT_FOUND', allocationId }
    }

    const lineResult = await client.query<Row>(
      'SELECT allocation_line_id,line_type,beneficiary_id,rule_id,basis,amount_minor::text AS amount_minor,' +
      'currency,reason,source_reference FROM creator_revenue_allocation_lines ' +
      'WHERE allocation_id=$1 ORDER BY allocation_line_id',
      [allocationId],
    )
    const lifecycleResult = await client.query<Row>(
      'SELECT event_type,related_allocation_id FROM creator_revenue_allocation_events WHERE allocation_id=$1',
      [allocationId],
    )
    const associationResult = await client.query<Row>(
      'SELECT l.beneficiary_id,l.currency,SUM(l.amount_minor)::text AS allocation_amount_minor,' +
      'a.account_id,a.status AS account_status,' +
      'COALESCE(posted.ledger_net_amount_minor,\'0\') AS ledger_net_amount_minor,' +
      'COALESCE(posted.ledger_transaction_ids,ARRAY[]::text[]) AS ledger_transaction_ids ' +
      'FROM creator_revenue_allocation_lines l ' +
      'LEFT JOIN wallet_accounts a ON a.owner_type=\'CREATOR\' AND a.owner_id=l.beneficiary_id ' +
      'AND a.account_code=\'CREATOR_PAYABLE\' AND a.currency=l.currency ' +
      'LEFT JOIN LATERAL (' +
      ' SELECT SUM(CASE WHEN e.direction=\'CREDIT\' THEN e.amount_minor ELSE -e.amount_minor END)::text AS ledger_net_amount_minor,' +
      ' ARRAY_AGG(DISTINCT t.transaction_id ORDER BY t.transaction_id) AS ledger_transaction_ids ' +
      ' FROM ledger_entries e INNER JOIN ledger_transactions t ON t.transaction_id=e.transaction_id ' +
      ' WHERE e.account_id=a.account_id AND e.currency=l.currency AND e.source_type=$2 AND e.source_id=$3 AND t.status=\'POSTED\'' +
      ') posted ON TRUE ' +
      'WHERE l.allocation_id=$1 AND l.line_type=\'BENEFICIARY\' ' +
      'GROUP BY l.beneficiary_id,l.currency,a.account_id,a.status,posted.ledger_net_amount_minor,posted.ledger_transaction_ids ' +
      'ORDER BY l.beneficiary_id,l.currency',
      [allocationId, header.source_type, header.source_id],
    )

    const lines: CreatorAllocationStatementLine[] = lineResult.rows.map((row) => ({
      allocationLineId: String(row.allocation_line_id),
      lineType: row.line_type as 'BENEFICIARY' | 'RETAINED',
      beneficiaryId: row.beneficiary_id == null ? null : String(row.beneficiary_id),
      ruleId: row.rule_id == null ? null : String(row.rule_id),
      basis: row.basis == null ? null : String(row.basis),
      amountMinor: String(row.amount_minor),
      currency: String(row.currency),
      reason: String(row.reason),
      sourceReference: String(row.source_reference),
    }))
    const sum = (lineType: 'BENEFICIARY' | 'RETAINED') =>
      lines.filter(line => line.lineType === lineType).reduce((total, line) => total + BigInt(line.amountMinor), 0n)
    const beneficiaryTotal = sum('BENEFICIARY')
    const retainedTotal = sum('RETAINED')
    const payableBase = BigInt(String(header.payable_base_minor))
    if (beneficiaryTotal + retainedTotal !== payableBase) throw new Error('CREATOR_ALLOCATION_STATEMENT_CONSERVATION_FAILED')

    const ledgerAssociations: CreatorAllocationLedgerAssociation[] = associationResult.rows.map((row) => {
      const allocationAmountMinor = String(row.allocation_amount_minor)
      const ledgerNetAmountMinor = String(row.ledger_net_amount_minor)
      const accountId = row.account_id == null ? null : String(row.account_id)
      const ledgerTransactionIds = Array.isArray(row.ledger_transaction_ids)
        ? row.ledger_transaction_ids.map(String) : []
      // A zero net balance is not proof that no ledger posting exists: posted
      // entries can offset each other. Only an empty transaction set is NOT_POSTED.
      const status: CreatorAllocationLedgerAssociation['status'] =
        accountId === null ? 'MISSING_ACCOUNT' :
        ledgerTransactionIds.length === 0 ? 'NOT_POSTED' :
        BigInt(ledgerNetAmountMinor) === BigInt(allocationAmountMinor) ? 'MATCHED' : 'AMOUNT_MISMATCH'
      return {
        beneficiaryId: String(row.beneficiary_id),
        accountId,
        accountStatus: row.account_status == null ? null : String(row.account_status),
        currency: String(row.currency),
        allocationAmountMinor,
        ledgerNetAmountMinor,
        ledgerTransactionIds,
        status,
      }
    })
    const lifecycle = lifecycleResult.rows[0]
    const allocationLifecycle: CreatorAllocationStatement['allocationLifecycle'] =
      lifecycle?.event_type === 'REVOKED' ? 'REVOKED' :
      lifecycle?.event_type === 'REBUILT' ? 'SUPERSEDED' : 'ACTIVE'
    const reconciliationStatus: CreatorAllocationStatement['reconciliationStatus'] =
      ledgerAssociations.length === 0 ? 'NOT_APPLICABLE' :
      ledgerAssociations.every(item => item.status === 'MATCHED') ? 'MATCHED' : 'RECONCILIATION_REQUIRED'

    const statement: CreatorAllocationStatement = {
      statementId: 'creator-allocation:' + String(header.allocation_id),
      allocationId: String(header.allocation_id),
      settlementCalculationId: String(header.settlement_calculation_id),
      sourceType: String(header.source_type),
      sourceId: String(header.source_id),
      sourceReference: String(header.source_reference),
      reportingPeriod: String(header.reporting_period),
      currency: String(header.currency),
      calculatedAt: new Date(String(header.calculated_at)).toISOString(),
      agreementVersion: String(header.agreement_version),
      licenseVersion: String(header.license_version),
      pricingVersion: String(header.pricing_version),
      royaltyRuleVersion: String(header.royalty_rule_version),
      commissionRuleVersion: String(header.commission_rule_version),
      payableBaseMinor: payableBase.toString(),
      beneficiaryTotalMinor: beneficiaryTotal.toString(),
      retainedTotalMinor: retainedTotal.toString(),
      lines,
      ledgerAssociations,
      allocationLifecycle,
      relatedAllocationId: lifecycle?.related_allocation_id == null ? null : String(lifecycle.related_allocation_id),
      reconciliationStatus,
      financialStatus: 'NOT_SETTLED',
    }
    await client.query('COMMIT')
    return { outcome: 'FOUND', statement }
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally {
    client.release()
  }
}


export type CreatorScopedAllocationStatement = Readonly<{
  statementId: string
  allocationId: string
  sourceType: string
  sourceId: string
  sourceReference: string
  reportingPeriod: string
  currency: string
  calculatedAt: string
  agreementVersion: string
  licenseVersion: string
  pricingVersion: string
  royaltyRuleVersion: string
  commissionRuleVersion: string
  creatorAmountMinor: string
  lines: readonly CreatorAllocationStatementLine[]
  ledgerAssociations: readonly CreatorAllocationLedgerAssociation[]
  allocationLifecycle: 'ACTIVE' | 'REVOKED' | 'SUPERSEDED'
  relatedAllocationId: string | null
  reconciliationStatus: 'MATCHED' | 'RECONCILIATION_REQUIRED' | 'NOT_APPLICABLE'
  financialStatus: 'NOT_SETTLED'
}>

export type CreatorScopedAllocationStatementResult =
  | Readonly<{ outcome: 'FOUND'; statement: CreatorScopedAllocationStatement }>
  | Readonly<{ outcome: 'NOT_FOUND'; allocationId: string }>

/**
 * Creator-facing allocation statement. Ownership is checked in SQL and only
 * this creator's beneficiary lines and Ledger associations are returned.
 * Retained amounts and other beneficiaries are deliberately not disclosed.
 */
export async function getCreatorAllocationStatementForBeneficiaryPostgres(
  pool: W07WebhookPostgresPool,
  allocationId: string,
  creatorId: string,
): Promise<CreatorScopedAllocationStatementResult> {
  const validCreatorId = typeof creatorId === 'string' && creatorId.length > 0 && creatorId.length <= 256 && creatorId.trim() === creatorId && !/[\\x00-\\x1f\\x7f]/.test(creatorId)
  if (!validId(allocationId) || !validCreatorId) throw new TypeError('CREATOR_ALLOCATION_STATEMENT_ID_INVALID')
  const client = await pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const headerResult = await client.query<Row>(
      'SELECT allocation_id,source_type,source_id,source_reference,reporting_period,currency,calculated_at,' +
      'agreement_version,license_version,pricing_version,royalty_rule_version,commission_rule_version ' +
      'FROM creator_revenue_allocations a WHERE allocation_id=$1 AND EXISTS (' +
      'SELECT 1 FROM creator_revenue_allocation_lines own_line WHERE own_line.allocation_id=a.allocation_id ' +
      'AND own_line.line_type=\'BENEFICIARY\' AND own_line.beneficiary_id=$2)',
      [allocationId, creatorId],
    )
    const header = headerResult.rows[0]
    if (!header) {
      await client.query('COMMIT')
      return { outcome: 'NOT_FOUND', allocationId }
    }
    const lineResult = await client.query<Row>(
      'SELECT allocation_line_id,line_type,beneficiary_id,rule_id,basis,amount_minor::text AS amount_minor,' +
      'currency,reason,source_reference FROM creator_revenue_allocation_lines ' +
      'WHERE allocation_id=$1 AND line_type=\'BENEFICIARY\' AND beneficiary_id=$2 ORDER BY allocation_line_id',
      [allocationId, creatorId],
    )
    const lifecycleResult = await client.query<Row>(
      'SELECT event_type,related_allocation_id FROM creator_revenue_allocation_events WHERE allocation_id=$1',
      [allocationId],
    )
    const associationResult = await client.query<Row>(
      'SELECT l.beneficiary_id,l.currency,SUM(l.amount_minor)::text AS allocation_amount_minor,' +
      'a.account_id,a.status AS account_status,' +
      'COALESCE(posted.ledger_net_amount_minor,\'0\') AS ledger_net_amount_minor,' +
      'COALESCE(posted.ledger_transaction_ids,ARRAY[]::text[]) AS ledger_transaction_ids ' +
      'FROM creator_revenue_allocation_lines l ' +
      'LEFT JOIN wallet_accounts a ON a.owner_type=\'CREATOR\' AND a.owner_id=l.beneficiary_id ' +
      'AND a.account_code=\'CREATOR_PAYABLE\' AND a.currency=l.currency ' +
      'LEFT JOIN LATERAL (' +
      ' SELECT SUM(CASE WHEN e.direction=\'CREDIT\' THEN e.amount_minor ELSE -e.amount_minor END)::text AS ledger_net_amount_minor,' +
      ' ARRAY_AGG(DISTINCT t.transaction_id ORDER BY t.transaction_id) AS ledger_transaction_ids ' +
      ' FROM ledger_entries e INNER JOIN ledger_transactions t ON t.transaction_id=e.transaction_id ' +
      ' WHERE e.account_id=a.account_id AND e.currency=l.currency AND e.source_type=$2 AND e.source_id=$3 AND t.status=\'POSTED\'' +
      ') posted ON TRUE ' +
      'WHERE l.allocation_id=$1 AND l.line_type=\'BENEFICIARY\' AND l.beneficiary_id=$4 ' +
      'GROUP BY l.beneficiary_id,l.currency,a.account_id,a.status,posted.ledger_net_amount_minor,posted.ledger_transaction_ids ' +
      'ORDER BY l.currency',
      [allocationId, header.source_type, header.source_id, creatorId],
    )
    const lines: CreatorAllocationStatementLine[] = lineResult.rows.map((row) => ({
      allocationLineId: String(row.allocation_line_id),
      lineType: 'BENEFICIARY',
      beneficiaryId: creatorId,
      ruleId: row.rule_id == null ? null : String(row.rule_id),
      basis: row.basis == null ? null : String(row.basis),
      amountMinor: String(row.amount_minor),
      currency: String(row.currency),
      reason: String(row.reason),
      sourceReference: String(row.source_reference),
    }))
    const creatorAmount = lines.reduce((total, line) => total + BigInt(line.amountMinor), 0n)
    const ledgerAssociations: CreatorAllocationLedgerAssociation[] = associationResult.rows.map((row) => {
      const allocationAmountMinor = String(row.allocation_amount_minor)
      const ledgerNetAmountMinor = String(row.ledger_net_amount_minor)
      const accountId = row.account_id == null ? null : String(row.account_id)
      const ledgerTransactionIds = Array.isArray(row.ledger_transaction_ids) ? row.ledger_transaction_ids.map(String) : []
      const status: CreatorAllocationLedgerAssociation['status'] =
        accountId === null ? 'MISSING_ACCOUNT' :
        ledgerTransactionIds.length === 0 ? 'NOT_POSTED' :
        BigInt(ledgerNetAmountMinor) === BigInt(allocationAmountMinor) ? 'MATCHED' : 'AMOUNT_MISMATCH'
      return {
        beneficiaryId: creatorId, accountId,
        accountStatus: row.account_status == null ? null : String(row.account_status),
        currency: String(row.currency), allocationAmountMinor, ledgerNetAmountMinor,
        ledgerTransactionIds, status,
      }
    })
    const lifecycle = lifecycleResult.rows[0]
    const allocationLifecycle: CreatorScopedAllocationStatement['allocationLifecycle'] =
      lifecycle?.event_type === 'REVOKED' ? 'REVOKED' :
      lifecycle?.event_type === 'REBUILT' ? 'SUPERSEDED' : 'ACTIVE'
    const reconciliationStatus: CreatorScopedAllocationStatement['reconciliationStatus'] =
      ledgerAssociations.length === 0 ? 'NOT_APPLICABLE' :
      ledgerAssociations.every(item => item.status === 'MATCHED') ? 'MATCHED' : 'RECONCILIATION_REQUIRED'
    const statement: CreatorScopedAllocationStatement = {
      statementId: 'creator-allocation:' + String(header.allocation_id),
      allocationId: String(header.allocation_id),
      sourceType: String(header.source_type), sourceId: String(header.source_id),
      sourceReference: String(header.source_reference), reportingPeriod: String(header.reporting_period),
      currency: String(header.currency), calculatedAt: new Date(String(header.calculated_at)).toISOString(),
      agreementVersion: String(header.agreement_version), licenseVersion: String(header.license_version),
      pricingVersion: String(header.pricing_version), royaltyRuleVersion: String(header.royalty_rule_version),
      commissionRuleVersion: String(header.commission_rule_version), creatorAmountMinor: creatorAmount.toString(),
      lines, ledgerAssociations, allocationLifecycle,
      relatedAllocationId: lifecycle?.related_allocation_id == null ? null : String(lifecycle.related_allocation_id),
      reconciliationStatus, financialStatus: 'NOT_SETTLED',
    }
    await client.query('COMMIT')
    return { outcome: 'FOUND', statement }
  } catch (error) {
    try { await client.query('ROLLBACK') } catch { /* preserve original failure */ }
    throw error
  } finally {
    client.release()
  }
}
