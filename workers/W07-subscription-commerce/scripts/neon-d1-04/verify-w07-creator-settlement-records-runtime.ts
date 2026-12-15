import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import {
  CreatorSettlementRecordError,
  recordCreatorSettlementReconciliationPostgres,
  recordCreatorSettlementStatementPostgres,
} from '../../src/creator-settlement-records-postgres.js'
import { recordCreatorRevenueAllocationPostgres } from '../../src/creator-revenue-allocation-postgres.js'
import { createWalletAccount, postBalancedLedgerTransaction } from '../../src/ledger-posting-postgres.js'
import type { RevenueAllocationSnapshot } from '../../src/revenue-allocation-snapshot.js'
import type { W07WebhookPostgresPool } from '../../src/payment-webhook-database-postgres.js'

const connectionString=process.env.PGURL
if(!connectionString) throw new Error('PGURL_REQUIRED')
const pool=new Pool({connectionString,max:2})
const db=pool as unknown as W07WebhookPostgresPool
const suffix=randomUUID().replace(/-/g,'')
const sourceId='pay007_settlement_order_'+suffix
const sourceReference='order:'+sourceId
const licenseId='license_'+suffix
const creatorId='creator_'+suffix
const allocationId='allocation_'+suffix
const settlementCalculationId='calc_'+suffix
const ledgerTransactionId='ledger_'+suffix
const platformAccountId='platform_clearing_'+suffix
const creatorAccountId='creator_payable_'+suffix
const calculatedAt='2026-12-01T00:00:00.000Z'

const allocationSnapshot: RevenueAllocationSnapshot = {
  settlementCalculationId,
  allocationVersion:'allocation-v1',
  calculationVersion:'calculation-v1',
  agreementVersion:'agreement-v1',
  licenseVersion:'license-v1',
  pricingVersion:'pricing-v1',
  royaltyRuleVersion:'royalty-v1',
  commissionRuleVersion:'commission-v1',
  reportingPeriod:'MONTHLY',
  basisSnapshot:{basis:'ORDER',scope:sourceReference,sourceReference,licenseId},
  rateSnapshot:{royaltyRuleVersion:'royalty-v1',commissionRuleVersion:'commission-v1'},
  participantsSnapshot:[{
    partyRef:creatorId,shareType:'ROYALTY',shareRate:'10000/10000',basis:'NET_SALES',
    effectiveFrom:'2026-01-01T00:00:00.000Z',effectiveTo:null,
  }],
  calculatedAt,
  currency:'USD',
  payableBaseMinor:'10000',
  allocations:[{
    allocationId:'line_'+suffix,allocationVersion:'allocation-v1',beneficiaryId:creatorId,
    ruleId:'royalty-rule-v1',basis:'NET_SALES',amountMinor:'9250',currency:'USD',
    reason:'ROYALTY',sourceReference,
  }],
  retainedAmounts:[{
    amountMinor:'750',currency:'USD',reason:'UNALLOCATED_RULE_SHARE_RETAINED',sourceReference,
  }],
}
const statement={
  statementId:'pay007_statement_'+suffix,statementVersion:1,licenseId,
  periodStart:'2026-11-01T00:00:00.000Z',periodEnd:'2026-12-01T00:00:00.000Z',reportingPeriod:'MONTHLY' as const,
  reportRefs:['report_'+suffix],calculationRefs:[settlementCalculationId],allocationRefs:[allocationId],currency:'USD',
  grossAmountMinor:'10000',royaltyAmountMinor:'9250',commissionAmountMinor:'0',serviceFeeAmountMinor:'0',
  taxReference:null,adjustmentAmountMinor:'0',netAmountMinor:'9250',
  componentsSnapshot:[{component:'ROYALTY',amountMinor:'9250',sourceReference:'rule:royalty-'+suffix}],
  agreementVersion:'agreement-v1',licenseVersion:'license-v1',pricingVersion:'pricing-v1',
  calculationVersion:'calculation-v1',calculatedAt,idempotencyKey:'pay007:statement:'+suffix,
}
try{
  const allocation=await recordCreatorRevenueAllocationPostgres(db,{
    allocationId,sourceType:'ORDER',sourceId,sourceReference,
    idempotencyKey:'pay007:allocation:'+suffix,snapshot:allocationSnapshot,
  })
  if(allocation.state!=='RECORDED'||allocation.replayed||allocation.settlementCalculationId!==settlementCalculationId)
    throw new Error('PAY007_ALLOCATION_SOURCE_FIXTURE_FAILED')

  const platformAccount=await createWalletAccount(db,{
    accountId:platformAccountId,ownerType:'PLATFORM',ownerId:'platform_'+suffix,
    accountCode:'PLATFORM_CLEARING',currency:'USD',normalBalance:'DEBIT',
  })
  const creatorAccount=await createWalletAccount(db,{
    accountId:creatorAccountId,ownerType:'CREATOR',ownerId:creatorId,
    accountCode:'CREATOR_PAYABLE',currency:'USD',normalBalance:'CREDIT',
  })
  if(!['CREATED','ALREADY_EXISTS'].includes(platformAccount.outcome) ||
     !['CREATED','ALREADY_EXISTS'].includes(creatorAccount.outcome))
    throw new Error('PAY007_LEDGER_ACCOUNT_FIXTURE_FAILED')
  const ledger=await postBalancedLedgerTransaction(db,{
    transactionId:ledgerTransactionId,
    transactionType:'CREATOR_REVENUE_ALLOCATION',
    sourceType:'ORDER',
    sourceId,
    idempotencyKey:'pay007:ledger:'+suffix,
    requestHash:'a'.repeat(64),
    currency:'USD',
    occurredAt:calculatedAt,
    lines:[
      {accountId:platformAccountId,direction:'DEBIT',amountMinor:9250},
      {accountId:creatorAccountId,direction:'CREDIT',amountMinor:9250},
    ],
  })
  if(ledger.outcome!=='POSTED')throw new Error('PAY007_LEDGER_SOURCE_FIXTURE_FAILED')
  const observedResult=await pool.query<{observed_amount_minor:string}>(
    `SELECT COALESCE(SUM(e.amount_minor),0)::text AS observed_amount_minor
     FROM ledger_entries e INNER JOIN ledger_transactions t ON t.transaction_id=e.transaction_id
     WHERE t.transaction_id=$1 AND t.status='POSTED' AND e.account_id=$2 AND e.direction='CREDIT' AND e.currency=$3`,
    [ledgerTransactionId,creatorAccountId,'USD'],
  )
  const observedAmountMinor=observedResult.rows[0]?.observed_amount_minor
  if(observedAmountMinor!=='9250')throw new Error('PAY007_LEDGER_OBSERVED_AMOUNT_FIXTURE_FAILED')

  const first=await recordCreatorSettlementStatementPostgres(db,statement)
  if(first.state!=='RECORDED'||first.replayed)throw new Error('PAY007_STATEMENT_CREATE_FAILED')
  const replay=await recordCreatorSettlementStatementPostgres(db,statement)
  if(!replay.replayed)throw new Error('PAY007_STATEMENT_REPLAY_FAILED')
  let conflict=false
  try{await recordCreatorSettlementStatementPostgres(db,{...statement,netAmountMinor:'9251'})}
  catch(error){conflict=error instanceof CreatorSettlementRecordError&&error.code==='IDEMPOTENCY_CONFLICT'}
  if(!conflict)throw new Error('PAY007_STATEMENT_CHANGED_REPLAY_DID_NOT_CONFLICT')

  const reconciliation={
    reconciliationId:'pay007_reconciliation_'+suffix,statementId:statement.statementId,statementVersion:1,
    allocationRefs:statement.allocationRefs,ledgerTransactionRefs:[ledgerTransactionId],result:'MATCHED' as const,
    variances:[],expectedAmountMinor:statement.netAmountMinor,observedAmountMinor,currency:'USD',
    algorithmVersion:'reconciliation-v1',idempotencyKey:'pay007:reconciliation:'+suffix,
    reconciledAt:'2026-12-01T00:01:00.000Z',
  }
  const recon=await recordCreatorSettlementReconciliationPostgres(db,reconciliation)
  if(recon.state!=='RECORDED'||recon.replayed)throw new Error('PAY007_RECONCILIATION_CREATE_FAILED')
  const reconReplay=await recordCreatorSettlementReconciliationPostgres(db,reconciliation)
  if(!reconReplay.replayed)throw new Error('PAY007_RECONCILIATION_REPLAY_FAILED')
  const stored=await pool.query<{statement_count:string;reconciliation_count:string}>(
    `SELECT (SELECT count(*)::text FROM creator_settlement_statements WHERE statement_id=$1) AS statement_count,
            (SELECT count(*)::text FROM creator_settlement_reconciliations WHERE reconciliation_id=$2) AS reconciliation_count`,
    [statement.statementId,reconciliation.reconciliationId],
  )
  if(stored.rows[0]?.statement_count!=='1'||stored.rows[0]?.reconciliation_count!=='1')
    throw new Error('PAY007_SETTLEMENT_PERSISTED_ROW_COUNT_MISMATCH')
  process.stdout.write('PAY-007 PostgreSQL 18 settlement rehearsal passed: allocation provenance, posted Ledger source linkage, immutable statement/reconciliation create and replay, and changed-payload conflict.\\n')
}finally{await pool.end()}
